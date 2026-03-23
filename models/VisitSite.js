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

// Initialize VisitSites Table
async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'visitSites')
    BEGIN
      CREATE TABLE visitSites (
        id INT IDENTITY(1,1) PRIMARY KEY,
        customerName NVARCHAR(255) NOT NULL,
        visitDate DATE NOT NULL,
        siteLocation NVARCHAR(255) NOT NULL,
        purpose NVARCHAR(255) NOT NULL,
        notes NVARCHAR(MAX) NULL,
        createdBy NVARCHAR(255) NOT NULL,
        formattedVisitId AS ('VST' + RIGHT('000' + CAST(id AS NVARCHAR(10)), 3)) PERSISTED,
        createdAt DATETIME DEFAULT GETDATE(),
        isActive BIT DEFAULT 1
      )
    END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'createdAt' AND Object_ID = Object_ID(N'visitSites'))
      BEGIN
        ALTER TABLE visitSites ADD createdAt DATETIME DEFAULT GETDATE();
        PRINT '✅ createdAt column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'isActive' AND Object_ID = Object_ID(N'visitSites'))
      BEGIN
        ALTER TABLE visitSites ADD isActive BIT DEFAULT 1;
        PRINT '✅ isActive column added';
      END
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("✅ VisitSites table initialized");
  } catch (error) {
    console.error("❌ Error initializing table:", error);
  }
}

// Call initializeTable
initializeTable();

// Export connection
module.exports = poolPromise;