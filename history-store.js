const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function historyStore(filename) {
  function read() {
    try {
      const rows = JSON.parse(fs.readFileSync(filename, 'utf8'));
      if (!Array.isArray(rows)) throw new Error('Invalid download history');
      return rows;
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }
  function write(rows) {
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    const temp = filename + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(rows), 'utf8');
    fs.renameSync(temp, filename);
    return rows;
  }
  return {
    list: () => read().map((row) => ({ ...row, exists: fs.existsSync(row.file) })),
    add: (records) => write([...records.map((row) => ({ ...row, id: randomUUID(), date: new Date().toISOString() })), ...read()]),
    forget: (id) => write(read().filter((row) => row.id !== id)),
  };
}

module.exports = { historyStore };
