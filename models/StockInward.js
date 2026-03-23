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
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'stocks_inwards')
    BEGIN
      CREATE TABLE stocks_inwards (
        id INT IDENTITY(1,1) PRIMARY KEY,
        VendorName NVARCHAR(255),
        GSTOption NVARCHAR(50),
        UploadInvoice NVARCHAR(255) NULL,
        Invoice NVARCHAR (255),
        InvoiceDate NVARCHAR(255),
        CreatedBy NVARCHAR(255),
        Items NVARCHAR(MAX),
        CreatedAt DATETIME DEFAULT GETDATE()
      )
    END
  `;
  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("Stocks Inwards table initialized");
  } catch (error) {
    console.error("Error initializing table:", error);
  }
}

initializeTable();

module.exports = poolPromise;