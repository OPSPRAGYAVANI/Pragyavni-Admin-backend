const sql = require("mssql");

const config = {
  user: process.env.DB_USER || "sa",
  password: process.env.DB_PASSWORD || "BIO",
  server: process.env.DB_SERVER || "localhost\\SQLEXPRESS",
  database: process.env.DB_NAME || "pragyavani",
  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 30000
  },
  options: {
    encrypt: false,
    trustServerCertificate: true
  }
};

const poolPromise = new sql.ConnectionPool(config)
  .connect()
  .then(pool => {
    console.log('Connected to MSSQL');
    return pool;
  })
  .catch(err => console.log('Database Connection Failed: ', err));

async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'quotations')
    BEGIN
      CREATE TABLE quotations (
        id INT IDENTITY(1,1) PRIMARY KEY,
        QuotationDate NVARCHAR(255),
        QuotationNo NVARCHAR(255),
        CustomerName NVARCHAR(255),
        ContactDetails NVARCHAR(255),
        EmailId NVARCHAR(255),
        ContactNo NVARCHAR(255),
        WorkLocation NVARCHAR(255),
        WorkType NVARCHAR(255),
        Terms NVARCHAR(MAX),
        Format NVARCHAR(10),
        Items NVARCHAR(MAX),
        CreatedBy NVARCHAR(255) NULL,
        Reference NVARCHAR(255) NULL, -- Added Reference column
        PlaceOfSupply NVARCHAR(255) NULL, -- Added PlaceOfSupply column
        ShipTo NVARCHAR(MAX) NULL, -- Added ShipTo column
        BoqData NVARCHAR(MAX) NULL, -- Added BoqData column for Base64 uploads (PDF/Excel)
        Status INT DEFAULT 1 -- Added Status column with default 1
      )
    END
  `;
  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("Quotations table initialized");
  } catch (error) {
    console.error("Error initializing table:", error);
  }
}

initializeTable();

module.exports = poolPromise;