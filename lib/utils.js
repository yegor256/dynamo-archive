// SPDX-FileCopyrightText: Copyright (c) 2013-2026 Yegor Bugayenko
// SPDX-License-Identifier: MIT

/**
 * Copyright 2013-2025 Yegor Bugayenko
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

require('dotenv').config({quiet: true});
var minimist = require('minimist');
var DynamoDB = require('@aws-sdk/client-dynamodb').DynamoDB;
var NodeHttpHandler = require('@smithy/node-http-handler').NodeHttpHandler;
var ProxyAgent = require('proxy-agent').ProxyAgent;

module.exports = {};

module.exports.dynamo = function(opts) {
    var config = {
        region: opts.region || process.env.AWS_DEFAULT_REGION || 'us-east-1',
        // Preserve prompt CLI exit instead of keeping idle SDK v3 sockets alive.
        requestHandler: new NodeHttpHandler({
            httpAgent: {keepAlive: false},
            httpsAgent: {keepAlive: false}
        })
    };
    var key = opts.key || process.env.AWS_ACCESS_KEY_ID;
    var secret = opts.secret || process.env.AWS_SECRET_ACCESS_KEY;
    if (key || secret) {
        config.credentials = {
            accessKeyId: key,
            secretAccessKey: secret,
            sessionToken: opts.session || process.env.AWS_SESSION_TOKEN
        };
    }
    if (process.env.https_proxy) {
        var agent = new ProxyAgent({getProxyForUrl: function() { return process.env.https_proxy; }});
        config.requestHandler = new NodeHttpHandler({
            httpAgent: agent,
            httpsAgent: agent
        });
    }
    if (process.env.AWS_DYNAMODB_ENDPOINT) {
        config.endpoint = process.env.AWS_DYNAMODB_ENDPOINT;
    }
    return new DynamoDB(config);
};

// Keep the Buffer JSON representation used by v2 archives, including nested values.
module.exports.stringify = function(item) {
    return JSON.stringify(item, function(key, value) {
        return value instanceof Uint8Array ? Buffer.from(value).toJSON() : value;
    });
};

module.exports.parse = function(line) {
    return JSON.parse(line, function(key, value) {
        if (value && value.type === 'Buffer' && Array.isArray(value.data)) {
            return Buffer.from(value.data);
        }
        return value;
    });
};

// `opts` should be an object with keys: demand, optional, usage
module.exports.config = function(opts) {
    var args = minimist(process.argv.slice(2), opts);
    var filtered = {};
    opts.demand.concat(opts.optional).forEach(
        function(k) {
            if (args[k] !== undefined) {
                var t = typeof args[k];
                if (t !== 'string' && t !== 'number' && t !== 'boolean') {
                    console.error('> Invalid value for argument --' + k);
                    process.exit(1);
                }
                filtered[k] = args[k];
            }
        }
    );
    // Ensure required params are present
    if (opts.demand.reduce(function(m, k) {
        return m || filtered[k] == undefined;
    }, false)) {
        console.error('> Missing required argument')
        console.error(opts.usage);
        process.exit(1);
    }
    return filtered;
};
