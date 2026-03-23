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
    console.log("✅ Connected to MSSQL Database for Assets");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed: ", err);
    throw err;
  });

// Initialize Assets Handover Table
async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'assets_handover')
    BEGIN
      CREATE TABLE assets_handover (
        id INT IDENTITY(1,1) PRIMARY KEY,
        EmployeeName NVARCHAR(255) NOT NULL,
        HandoverDate DATE NOT NULL,
        PersonalEmail NVARCHAR(255) NOT NULL,
        EmpId NVARCHAR(50) NOT NULL,
        ContactNumber NVARCHAR(50) NOT NULL,
        LegalId NVARCHAR(255) NOT NULL,
        OfficialEmail NVARCHAR(255) NOT NULL,
        WorkingCity NVARCHAR(255) NOT NULL,
        WorkingOffice NVARCHAR(255) NOT NULL,
        LaptopModel NVARCHAR(255) NULL,
        LaptopSerial NVARCHAR(255) NULL,
        MobileModel NVARCHAR(255) NULL,
        MobileSerial NVARCHAR(255) NULL,
        MouseModel NVARCHAR(255) NULL,
        MouseSerial NVARCHAR(255) NULL,
        DataCardModel NVARCHAR(255) NULL,
        DataCardSerial NVARCHAR(255) NULL,
        LaptopBagModel NVARCHAR(255) NULL,
        LaptopBagSerial NVARCHAR(255) NULL,
        OtherItemsModel NVARCHAR(255) NULL,
        OtherItemsSerial NVARCHAR(255) NULL,
        RecipientName NVARCHAR(255) NOT NULL,
        HandoverBy NVARCHAR(255) NOT NULL,
        RecipientSignature NVARCHAR(255) NOT NULL,
        HandoverSignature NVARCHAR(255) NOT NULL,
        RecipientDate DATE NOT NULL,
        HandoverEmpId NVARCHAR(50) NOT NULL,
        HrDept NVARCHAR(255) NOT NULL,
        HrDate DATE NOT NULL,
        CreatedBy NVARCHAR(255) NOT NULL,
        CreatedAt DATETIME DEFAULT GETDATE(),
        IsActive BIT DEFAULT 1
      )
    END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'CreatedAt' AND Object_ID = Object_ID(N'assets_handover'))
      BEGIN
        ALTER TABLE assets_handover ADD CreatedAt DATETIME DEFAULT GETDATE();
        PRINT '✅ CreatedAt column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'IsActive' AND Object_ID = Object_ID(N'assets_handover'))
      BEGIN
        ALTER TABLE assets_handover ADD IsActive BIT DEFAULT 1;
        PRINT '✅ IsActive column added';
      END
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("✅ Assets Handover table initialized");
  } catch (error) {
    console.error("❌ Error initializing table:", error);
  }
}

// Call initializeTable
initializeTable();

// Export connection
module.exports = poolPromise;