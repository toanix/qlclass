// Trên Workers dùng bản web/hrana của libSQL, tránh native binding.
const web = require('@libsql/client/web');

module.exports = { createClient: web.createClient };
