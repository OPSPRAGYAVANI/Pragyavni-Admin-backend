const xlsx = require('xlsx');
const sql = require('mssql');
const path = require('path');
require('dotenv').config(); 

const filePath = path.join(__dirname, 'Data for Vendor.xlsx');


const config = {
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  server: process.env.DB_SERVER,
  database: process.env.DB_NAME,
  options: {
    encrypt: false, 
    trustServerCertificate: true,
  }
};

async function importVendors() {
  try {
    const workbook = xlsx.readFile(filePath);
    const sheetName = workbook.SheetNames[0];
    const data = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

    await sql.connect(config);
    console.log('✅ Connected to MSSQL...');

  
    await sql.query`DELETE FROM dbo.vendors`;
    console.log('🗑️ Old data deleted.');

   
    for (let row of data) {
      try {
        await sql.query`
          INSERT INTO dbo.vendors (
            VendorCode, VendorName, VendorAddress, PinCode, PocName,
            PocContact, GstNumber, ServiceType, AccountNo, IfscCode,
            AccountHolderName, BankName, CreatedBy, CreatedDate
          ) VALUES (
            ${row.VendorCode || ''}, 
            ${row.VendorName || ''}, 
            ${row.VendorAddress || ''}, 
            ${row.PinCode || '000000'}, 
            ${row.PocName || ''},
            ${row.PocContact || ''}, 
            ${row.GstNumber || ''}, 
            ${row.ServiceType || ''}, 
            ${row.AccountNo || ''}, 
            ${row.IfscCode || ''},
            ${row.AccountHolderName || ''}, 
            ${row.BankName || ''}, 
            ${row.CreatedBy || 'System'}, 
            ${row.CreatedDate ? new Date(row.CreatedDate) : new Date()}
          )
        `;
      } catch (rowErr) {
        console.error('❌ Error inserting row:', row, '\n⛔', rowErr.message);
      }
    }

    console.log('✅ Data inserted successfully!');
    await sql.close();
  } catch (err) {
    console.error('❌ Fatal Error:', err.message);
  }
}

importVendors();
