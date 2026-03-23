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
    console.log("✅ Connected to MSSQL Database for Purchase Orders");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed: ", err);
    throw err;
  });

// Initialize Purchase Orders and Items Tables
async function initializeTables() {
  const createPurchaseOrdersTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'PurchaseOrders')
    BEGIN
      CREATE TABLE PurchaseOrders (
        id INT IDENTITY(1,1) PRIMARY KEY,
        PONumber NVARCHAR(50) NOT NULL UNIQUE,
        PODate DATE NOT NULL,
        DueDate DATE NULL, -- Added DueDate column
        VendorName NVARCHAR(255) NOT NULL,
        ContactNo NVARCHAR(50) NULL,
        DeliveryAddress NVARCHAR(MAX) NOT NULL,
        MaterialWorkDetails NVARCHAR(MAX) NOT NULL,
        Terms NVARCHAR(MAX) NULL,
        Format NVARCHAR(10) NOT NULL,
        CreatedBy NVARCHAR(255) NOT NULL,
        CreatedAt DATETIME DEFAULT GETDATE(),
        FormattedPOId AS ('PS' + RIGHT('0000' + CAST(id AS NVARCHAR(10)), 4)) PERSISTED,
        GstNumber NVARCHAR(50) NULL
      )
    END
    ELSE
    BEGIN
      -- Add DueDate column if it doesn't exist
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('PurchaseOrders') AND name = 'DueDate')
      BEGIN
        ALTER TABLE PurchaseOrders ADD DueDate DATE NULL
      END
    END
  `;

  const createPurchaseOrderItemsTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'PurchaseOrderItems')
    BEGIN
      CREATE TABLE PurchaseOrderItems (
        id INT IDENTITY(1,1) PRIMARY KEY,
        POId INT NOT NULL,
        Description NVARCHAR(MAX) NOT NULL,
        Quantity INT NOT NULL,
        Unit NVARCHAR(50) NOT NULL,
        Price DECIMAL(18,2) NULL,
        Supply DECIMAL(18,2) NULL,
        Installation DECIMAL(18,2) NULL,
        TotalSupply DECIMAL(18,2) NULL,
        TotalInstallation DECIMAL(18,2) NULL,
        Total DECIMAL(18,2) NOT NULL,
        FOREIGN KEY (POId) REFERENCES PurchaseOrders(id)
      )
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createPurchaseOrdersTableQuery);
    await pool.request().query(createPurchaseOrderItemsTableQuery);
    console.log("✅ PurchaseOrders and PurchaseOrderItems tables initialized");
  } catch (error) {
    console.error("❌ Error initializing tables:", error);
  }
}

// Call initializeTables
initializeTables();

// Export connection
module.exports = poolPromise;