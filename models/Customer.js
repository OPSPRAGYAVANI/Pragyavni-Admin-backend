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

// Initialize Customers Table
async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'customers')
    BEGIN
      CREATE TABLE customers (
        id INT IDENTITY(1,1) PRIMARY KEY,
        CustomerName NVARCHAR(255) NOT NULL,
        CustomerAddress NVARCHAR(255) NOT NULL,
        POCName NVARCHAR(255) NULL,
        ContactNo NVARCHAR(50) NOT NULL,
        EmailId NVARCHAR(255) NOT NULL,
        GSTNumber NVARCHAR(15) NULL,
        CreatedBy NVARCHAR(255) NOT NULL,
        FormattedCustomerId AS ('PSC' + RIGHT('000' + CAST(id AS NVARCHAR(10)), 3)) PERSISTED,
        CustomerLoginID NVARCHAR(255) NULL,
        CustomerLoginPassword NVARCHAR(255) NULL,
        CreatedAt DATETIME DEFAULT GETDATE(),
        IsActive BIT DEFAULT 1
      )
    END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'CustomerLoginPassword' AND Object_ID = Object_ID(N'customers'))
      BEGIN
        ALTER TABLE customers ADD CustomerLoginPassword NVARCHAR(255) NULL;
        PRINT '✅ CustomerLoginPassword column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'CreatedAt' AND Object_ID = Object_ID(N'customers'))
      BEGIN
        ALTER TABLE customers ADD CreatedAt DATETIME DEFAULT GETDATE();
        PRINT '✅ CreatedAt column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'IsActive' AND Object_ID = Object_ID(N'customers'))
      BEGIN
        ALTER TABLE customers ADD IsActive BIT DEFAULT 1;
        PRINT '✅ IsActive column added';
      END
    END
  `;

  const updatePasswordsQuery = `
    UPDATE customers
    SET CustomerLoginPassword = 'Normal@2025'
    WHERE CustomerLoginPassword IS NULL OR CustomerLoginPassword = '';
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    await pool.request().query(updatePasswordsQuery);
    console.log("✅ Customers table initialized and passwords updated");
  } catch (error) {
    console.error("❌ Error initializing table:", error);
  }
}

// Call initializeTable
initializeTable();

// Export connection
module.exports = poolPromise;