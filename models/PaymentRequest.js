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
    console.log("✅ Connected to MSSQL Database for Payment Requests");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed: ", err);
    throw err;
  });

// Initialize Payment Requests Table
async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'payment_requests')
    BEGIN
      CREATE TABLE payment_requests (
        id INT IDENTITY(1,1) PRIMARY KEY,
        documentPath NVARCHAR(255) NULL,
        projectId NVARCHAR(50) NULL,
        purpose NVARCHAR(255) NULL,
        payToName NVARCHAR(255) NOT NULL,
        account NVARCHAR(50) NOT NULL,
        ifsc NVARCHAR(50) NOT NULL,
        approvedAmount DECIMAL(18,2) NOT NULL,
        approvalBy NVARCHAR(255) NULL,
        createdBy NVARCHAR(255) NOT NULL,
        status NVARCHAR(50) DEFAULT 'Pending',
        createdAt DATETIME DEFAULT GETDATE(),
        isActive BIT DEFAULT 1
      )
    END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'status' AND Object_ID = Object_ID(N'payment_requests'))
      BEGIN
        ALTER TABLE payment_requests ADD status NVARCHAR(50) DEFAULT 'Pending';
        PRINT '✅ Status column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'createdAt' AND Object_ID = Object_ID(N'payment_requests'))
      BEGIN
        ALTER TABLE payment_requests ADD createdAt DATETIME DEFAULT GETDATE();
        PRINT '✅ CreatedAt column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'isActive' AND Object_ID = Object_ID(N'payment_requests'))
      BEGIN
        ALTER TABLE payment_requests ADD isActive BIT DEFAULT 1;
        PRINT '✅ IsActive column added';
      END
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("✅ Payment Requests table initialized");
  } catch (error) {
    console.error("❌ Error initializing table:", error);
  }
}

// Call initializeTable
initializeTable();

// Export connection
module.exports = poolPromise;