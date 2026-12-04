// SPDX-FileCopyrightText: Copyright (c) 2013-2026 Yegor Bugayenko
// SPDX-License-Identifier: MIT

var path = require('path');
var fs = require('fs');
var http = require('http');
var utils = require('../lib/utils');
var test = require('tape').test
var dynalite = require('dynalite');
var exec = require('child_process').exec;
var DynamoDB = require('@aws-sdk/client-dynamodb').DynamoDB;

var tests = [];

tests.push(['Client configuration', async function(t, opts, done) {
    var client = utils.dynamo({
        key: 'command-line-key',
        secret: 'command-line-secret',
        session: 'command-line-token',
        region: 'eu-west-1'
    });
    t.equal(await client.config.region(), 'eu-west-1', 'Uses the requested region');
    var credentials = await client.config.credentials();
    t.equal(credentials.accessKeyId, 'command-line-key', 'Uses the requested key');
    t.equal(credentials.secretAccessKey, 'command-line-secret', 'Uses the requested secret');
    t.equal(credentials.sessionToken, 'command-line-token', 'Preserves session credentials');
    client.destroy();
    t.end();
    done();
}]);

tests.push(['Load archive', function (t, opts, done) {
    t.plan(3);
    var fixture = path.join(__dirname, 'fixture.jsonl');
    var cmd = './dynamo-restore.js --table testing-table < '+fixture;
    exec(cmd, opts, function(err, stdout, stderr) {
        t.notOk(err, 'Exit cleanly');
        t.notOk(stdout, 'Clean stdout');
        t.notOk(stderr, 'Clean stderr');
        done();
    });
}]);

tests.push(['Export archive', function (t, opts, done) {
    t.plan(5);
    var cmd = './dynamo-archive.js --table testing-table';
    exec(cmd, opts, function(err, stdout, stderr) {
        t.notOk(err, 'Exit cleanly');
        t.notOk(stderr, 'Clean stderr');
        t.ok(stdout.length > 0, 'Got results');
        var records = stdout.split('\n').filter(function(v) { return v.length > 0; });
        t.ok(records.length == 4, 'Found items');
        var expected = fs.readFileSync(path.join(__dirname, 'fixture.jsonl'), 'utf8')
            .trim().split('\n').map(JSON.parse);
        var byKey = function(a, b) {
            return JSON.stringify(a.Name).localeCompare(JSON.stringify(b.Name)) ||
                Number(a.Value.N) - Number(b.Value.N);
        };
        t.deepEqual(records.map(JSON.parse).sort(byKey), expected.sort(byKey),
            'Preserved DynamoDB types, including binary and nested binary sets');
        done();
    });
}]);

tests.push(['Export archive with query', function (t, opts, done) {
    t.plan(4);
    var query = JSON.stringify({
        Name: {
            ComparisonOperator: 'EQ',
            AttributeValueList: [{
                S: 'foo'
            }]
        }
    }).replace(/"/g,'\\"');
    var cmd = './dynamo-archive.js --table testing-table --query "'+query+'"';
    exec(cmd, opts, function(err, stdout, stderr) {
        t.notOk(err, 'Exit cleanly');
        t.notOk(stderr, 'Clean stderr');
        t.ok(stdout.length > 0, 'Got results');
        var records = stdout.split('\n').filter(function(v) { return v.length > 0; });
        t.ok(records.length == 2, 'Found items');
        done();
    });
}]);

tests.push(['Export archive through proxy', function(t, opts, done) {
    t.plan(4);
    var requests = 0;
    var proxy = http.createServer(function(req, res) {
        ++requests;
        var upstream = http.request(opts.env.AWS_DYNAMODB_ENDPOINT, {
            method: req.method,
            headers: req.headers
        }, function(response) {
            res.writeHead(response.statusCode, response.headers);
            response.pipe(res);
        });
        upstream.on('error', function(err) { res.destroy(err); });
        req.pipe(upstream);
    });
    proxy.listen(0, '127.0.0.1', function() {
        var proxied = Object.assign({}, opts, {
            env: Object.assign({}, opts.env, {
                AWS_DYNAMODB_ENDPOINT: 'http://dynamodb.invalid',
                https_proxy: 'http://127.0.0.1:' + proxy.address().port
            })
        });
        exec('./dynamo-archive.js --table testing-table', proxied, function(err, stdout, stderr) {
            t.notOk(err, 'Exit cleanly through proxy');
            t.notOk(stderr, 'Clean stderr');
            t.equal(stdout.trim().split('\n').length, 4, 'Exports all records');
            t.ok(requests > 2, 'Routes table description and paginated scans through proxy');
            proxy.close(done);
        });
    });
}]);

(function() {
    var opts = {
        env: {
            AWS_ACCESS_KEY_ID: 'fake',
            AWS_SECRET_ACCESS_KEY: 'fake',
            AWS_DYNAMODB_ENDPOINT: 'http://localhost:',
            PATH: process.env.PATH
        },
        cwd: path.join(__dirname,'../bin/'),
        timeout: 10000
    };

    function runner() {
        var current = tests.shift();
        if (!current) {
            return dbServer.close();
        }

        test(current[0], function(t) {
            current[1].call(this, t, opts, runner);
        });
    }

    var dbServer = dynalite({createTableMs: 5});
    dbServer.listen(0, function(err) {
        if (err != null) {
            throw err;
        }
        opts.env.AWS_DYNAMODB_ENDPOINT += dbServer.address().port;
        var dynamo = new DynamoDB({
            region: 'us-east-1',
            credentials: {
                accessKeyId: opts.env.AWS_ACCESS_KEY_ID,
                secretAccessKey: opts.env.AWS_SECRET_ACCESS_KEY
            },
            endpoint: opts.env.AWS_DYNAMODB_ENDPOINT
        });
        var params = {
          AttributeDefinitions: [
            {
              AttributeName: 'Name',
              AttributeType: 'S',
            },
            {
              AttributeName: 'Value',
              AttributeType: 'N',
            }
          ],
          KeySchema: [
            {
              AttributeName: 'Name',
              KeyType: 'HASH',
            },
            {
              AttributeName: 'Value',
              KeyType: 'RANGE',
            }
          ],
          ProvisionedThroughput: {
            ReadCapacityUnits: 1,
            WriteCapacityUnits: 10
          },
          TableName: 'testing-table'
        };
        dynamo.createTable(params, function(err, data) {
            if (err != null) {
                throw err;
            }
            dynamo.destroy();
            runner();
        });
    });
})();
