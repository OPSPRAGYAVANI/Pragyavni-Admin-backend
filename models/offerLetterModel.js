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
    console.log("✅ Connected to MSSQL Database for Offer Letters");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed: ", err);
    throw err;
  });

// Initialize OfferLetters Table
async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'offerLetters')
    BEGIN
      CREATE TABLE offerLetters (
        id INT IDENTITY(1,1) PRIMARY KEY,
        name NVARCHAR(255) NOT NULL,
        jobStatus NVARCHAR(50) NOT NULL,
        empid NVARCHAR(50),
        internshipId NVARCHAR(50),
        location NVARCHAR(255) NOT NULL,
        salary NVARCHAR(50) NOT NULL,
        position NVARCHAR(255) NOT NULL,
        reportingManager NVARCHAR(255) NOT NULL,
        joiningDate DATE NOT NULL,
        email NVARCHAR(255) NOT NULL,
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIME DEFAULT GETDATE(),
        address NVARCHAR(255) ,
        isActive BIT DEFAULT 1
      )
    END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'jobStatus' AND Object_ID = Object_ID(N'offerLetters'))
      BEGIN
        ALTER TABLE offerLetters ADD jobStatus NVARCHAR(50) NOT NULL DEFAULT 'full-time';
        PRINT '✅ jobStatus column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'internshipId' AND Object_ID = Object_ID(N'offerLetters'))
      BEGIN
        ALTER TABLE offerLetters ADD internshipId NVARCHAR(50);
        PRINT '✅ internshipId column added';
      END
      IF EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'salary' AND Object_ID = Object_ID(N'offerLetters') AND system_type_id = 106)
      BEGIN
        ALTER TABLE offerLetters DROP COLUMN salary;
        ALTER TABLE offerLetters ADD salary NVARCHAR(50) NOT NULL;
        PRINT '✅ salary column changed to NVARCHAR';
      END
      IF EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'terms' AND Object_ID = Object_ID(N'offerLetters'))
      BEGIN
        ALTER TABLE offerLetters DROP COLUMN terms;
        PRINT '✅ terms column dropped';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'createdAt' AND Object_ID = Object_ID(N'offerLetters'))
      BEGIN
        ALTER TABLE offerLetters ADD createdAt DATETIME DEFAULT GETDATE();
        PRINT '✅ createdAt column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'isActive' AND Object_ID = Object_ID(N'offerLetters'))
      BEGIN
        ALTER TABLE offerLetters ADD isActive BIT DEFAULT 1;
        PRINT '✅ isActive column added';
      END
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("✅ OfferLetters table initialized");
  } catch (error) {
    console.error("❌ Error initializing OfferLetters table:", error);
  }
}

// Call initializeTable
initializeTable();

// Export connection
module.exports = poolPromise;