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

// Initialize Stock Tables
async function initializeTables() {
  const createStockOutwardTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'stock_outward')
    BEGIN
      CREATE TABLE stock_outward (
        id INT IDENTITY(1,1) PRIMARY KEY,
        ProjectID NVARCHAR(50) NOT NULL,
        WorkLocation NVARCHAR(255) NOT NULL,
        ItemDescription NVARCHAR(255) NOT NULL,
        ItemCode NVARCHAR(50) NOT NULL,
        ItemQty INT NOT NULL,
        ItemSN NVARCHAR(MAX) NOT NULL,
        TransportMode NVARCHAR(100) NOT NULL,
        ItemPic NVARCHAR(255) NULL,
        OutwardDate DATE DEFAULT CONVERT(date, GETDATE()),
        OutwardBy NVARCHAR(255) NOT NULL,
        OutwardTime TIME DEFAULT CONVERT(time, GETDATE()),
        CreatedBy NVARCHAR(255) NOT NULL,
        FormattedStockOutwardId AS ('SOUT' + RIGHT('000' + CAST(id AS NVARCHAR(10)), 3)) PERSISTED,
        CreatedAt DATETIME DEFAULT GETDATE(),
        IsActive BIT DEFAULT 1
      )
    END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'CreatedAt' AND Object_ID = Object_ID(N'stock_outward'))
      BEGIN
        ALTER TABLE stock_outward ADD CreatedAt DATETIME DEFAULT GETDATE();
        PRINT '✅ CreatedAt column added to stock_outward';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'IsActive' AND Object_ID = Object_ID(N'stock_outward'))
      BEGIN
        ALTER TABLE stock_outward ADD IsActive BIT DEFAULT 1;
        PRINT '✅ IsActive column added to stock_outward';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'OutwardDate' AND Object_ID = Object_ID(N'stock_outward'))
      BEGIN
        ALTER TABLE stock_outward ADD OutwardDate DATE DEFAULT CONVERT(date, GETDATE());
        PRINT '✅ OutwardDate column added to stock_outward';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'OutwardBy' AND Object_ID = Object_ID(N'stock_outward'))
      BEGIN
        ALTER TABLE stock_outward ADD OutwardBy NVARCHAR(255) NOT NULL;
        PRINT '✅ OutwardBy column added to stock_outward';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'OutwardTime' AND Object_ID = Object_ID(N'stock_outward'))
      BEGIN
        ALTER TABLE stock_outward ADD OutwardTime TIME DEFAULT CONVERT(time, GETDATE());
        PRINT '✅ OutwardTime column added to stock_outward';
      END
    END
  `;

  const createStockInwardTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'stocks_inwards')
    BEGIN
      CREATE TABLE stocks_inwards (
        id INT IDENTITY(1,1) PRIMARY KEY,
        VendorName NVARCHAR(255),
        GSTOption NVARCHAR(50),
        UploadInvoice NVARCHAR(255) NULL,
        Invoice NVARCHAR(255),
        InvoiceDate NVARCHAR(255),
        CreatedBy NVARCHAR(255),
        Items NVARCHAR(MAX),
        CreatedAt DATETIME DEFAULT GETDATE()
      )
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createStockInwardTableQuery);
    await pool.request().query(createStockOutwardTableQuery);
    console.log("✅ Stock tables initialized");
  } catch (error) {
    console.error("❌ Error initializing stock tables:", error);
  }
}

// Call initializeTables
initializeTables();

// Export connection
module.exports = poolPromise;