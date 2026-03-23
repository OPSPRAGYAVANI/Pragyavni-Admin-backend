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
    console.log("✅ Connected to MSSQL Database for Challan");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed for Challan: ", err);
    throw err;
  });

// Initialize Challan and Challan_Materials Tables
async function initializeTables() {
  const createChallanTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'challan')
    BEGIN
      CREATE TABLE challan (
        id INT IDENTITY(1,1) PRIMARY KEY,
        dcNo NVARCHAR(50) NOT NULL UNIQUE,
        pid NVARCHAR(50) NOT NULL,
        poNumber NVARCHAR(50) NULL,
        customerName NVARCHAR(255) NOT NULL,
        date DATE NULL,
        deliveryAddress NVARCHAR(MAX) NOT NULL,
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIME DEFAULT GETDATE(),
        isActive BIT DEFAULT 1
      )
    END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'createdAt' AND Object_ID = Object_ID(N'challan'))
      BEGIN
        ALTER TABLE challan ADD createdAt DATETIME DEFAULT GETDATE();
        PRINT '✅ createdAt column added to challan';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'isActive' AND Object_ID = Object_ID(N'challan'))
      BEGIN
        ALTER TABLE challan ADD isActive BIT DEFAULT 1;
        PRINT '✅ isActive column added to challan';
      END
    END
  `;

  const createChallanMaterialsTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'challan_materials')
    BEGIN
      CREATE TABLE challan_materials (
        id INT IDENTITY(1,1) PRIMARY KEY,
        challanId INT NOT NULL,
        material NVARCHAR(255) NOT NULL,
        description NVARCHAR(255) NOT NULL,
        unit NVARCHAR(50) NOT NULL,
        qty INT NOT NULL,
        FOREIGN KEY (challanId) REFERENCES challan(id) ON DELETE CASCADE
      )
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createChallanTableQuery);
    await pool.request().query(createChallanMaterialsTableQuery);
    console.log("✅ Challan and Challan_Materials tables initialized");
  } catch (error) {
    console.error("❌ Error initializing Challan tables:", error);
  }
}

// Call initializeTables
initializeTables();

// Export connection
module.exports = poolPromise;