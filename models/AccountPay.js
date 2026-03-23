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
    console.log("✅ Connected to MSSQL Database for Account Payments");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed for Account Payments: ", err);
    throw err;
  });

// Initialize Account Payments Table
async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'account_payments')
    BEGIN
      CREATE TABLE account_payments (
        id INT IDENTITY(1,1) PRIMARY KEY,
        documentPaths NVARCHAR(MAX) NULL, -- Changed from documentPath to documentPaths (JSON array)
        projectId NVARCHAR(50) NULL,
        purpose NVARCHAR(255) NULL,
        payToName NVARCHAR(255) NOT NULL,
        account NVARCHAR(50) NOT NULL,
        ifsc NVARCHAR(50) NOT NULL,
        approvedAmount DECIMAL(18,2) NOT NULL,
        approvalBy NVARCHAR(255) NULL,
        createdBy NVARCHAR(255) NOT NULL,
        type NVARCHAR(50) DEFAULT 'Miscellaneous',
        status NVARCHAR(50) DEFAULT 'Payment Done',
        createdAt DATETIME DEFAULT GETDATE(),
        isActive BIT DEFAULT 1,
        raiseRequestId INT NULL,
        raiseRequestType NVARCHAR(50) NULL
      )
    END
    ELSE
    BEGIN
      -- Check if documentPath column exists and rename it to documentPaths
      IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('account_payments') AND name = 'documentPath')
      BEGIN
        EXEC sp_rename 'account_payments.documentPath', 'documentPaths', 'COLUMN'
      END
      
      -- Alter column to NVARCHAR(MAX) if it's not already
      IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('account_payments') AND name = 'documentPaths' AND system_type_id <> 189)
      BEGIN
        ALTER TABLE account_payments ALTER COLUMN documentPaths NVARCHAR(MAX)
      END
      
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'status' AND Object_ID = Object_ID(N'account_payments'))
      BEGIN
        ALTER TABLE account_payments ADD status NVARCHAR(50) DEFAULT 'Payment Done';
        PRINT '✅ Status column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'createdAt' AND Object_ID = Object_ID(N'account_payments'))
      BEGIN
        ALTER TABLE account_payments ADD createdAt DATETIME DEFAULT GETDATE();
        PRINT '✅ CreatedAt column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'isActive' AND Object_ID = Object_ID(N'account_payments'))
      BEGIN
        ALTER TABLE account_payments ADD isActive BIT DEFAULT 1;
        PRINT '✅ IsActive column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'raiseRequestId' AND Object_ID = Object_ID(N'account_payments'))
      BEGIN
        ALTER TABLE account_payments ADD raiseRequestId INT NULL;
        PRINT '✅ raiseRequestId column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'raiseRequestType' AND Object_ID = Object_ID(N'account_payments'))
      BEGIN
        ALTER TABLE account_payments ADD raiseRequestType NVARCHAR(50) NULL;
        PRINT '✅ raiseRequestType column added';
      END
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("✅ Account Payments table initialized");
  } catch (error) {
    console.error("❌ Error initializing Account Payments table:", error);
  }
}

initializeTable();

module.exports = poolPromise;