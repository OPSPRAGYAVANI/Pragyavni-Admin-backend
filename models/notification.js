const sql = require("mssql");
require("dotenv").config();

// Database Config
const config = {
  user: process.env.DB_USER || "sa",
  password: process.env.DB_PASSWORD || "BIO",
  server: process.env.DB_SERVER || "localhost\\SQLEXPRESS",
  database: process.env.DB_NAME || "pragyavani",
  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 30000,
  },
  options: {
    encrypt: false,
    trustServerCertificate: true,
  },
};

// Create Connection Pool
const poolPromise = new sql.ConnectionPool(config)
  .connect()
  .then((pool) => {
    console.log("✅ Connected to MSSQL Database");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed: ", err);
    throw err;
  });

// Initialize Notifications Table
async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'notifications')
    BEGIN
      CREATE TABLE notifications (
        id INT IDENTITY(1,1) PRIMARY KEY,
        Message NVARCHAR(500) NOT NULL,
        CreatedBy NVARCHAR(255) NOT NULL,
        CreatedAt DATETIME DEFAULT GETDATE()
      )
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("✅ Notifications table initialized");
  } catch (error) {
    console.error("❌ Error initializing table:", error);
  }
}

// Call initializeTable
initializeTable();

// Export connection
module.exports = poolPromise;