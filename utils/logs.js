const sql = require("mssql");
const poolPromise = require("../models/AccountPay");

const getCreatedByName = (email) => {
  return email.split("@")[0]; 
};

const saveLog = async (req, action, module, details) => {
  try {
    // Check for variations of the user-email header (case-insensitive)
    const headers = req.headers || {};
    const userEmailHeader = headers['user-email'] || headers['User-Email'] || headers['userEmail'] || headers['user_email'];
    const userEmail = userEmailHeader || 'unknown@pragyavani.com';

    // Log a warning if the header is missing
    if (!userEmailHeader) {
      console.warn(`[saveLog Warning] user-email header missing in request for action: ${action}, module: ${module}. Using fallback: ${userEmail}`);
    }

    const createdByName = getCreatedByName(userEmail); 
    const pool = await poolPromise;
    await pool
      .request()
      .input("userEmail", sql.NVarChar, userEmail)
      .input("action", sql.NVarChar, action)
      .input("module", sql.NVarChar, module)
      .input("details", sql.NVarChar, JSON.stringify(details))
      .input("createdByName", sql.NVarChar, createdByName)
      .query(`
        INSERT INTO activity_logs (userEmail, action, module, details, createdByName)
        VALUES (@userEmail, @action, @module, @details, @createdByName)
      `);
  } catch (error) {
    console.error(`Error saving log for ${module} - ${action}:`, error);
  }
};

const getLogs = async (req) => {
  try {
    const { filterEmail, action, module } = req.query;
    const pool = await poolPromise;

    let query = "SELECT id, userEmail, action, module, details, createdByName, createdAt FROM activity_logs WHERE isActive = 1";
    const queryParams = [];

    if (filterEmail) {
      query += " AND userEmail = @filterEmail";
      queryParams.push({ name: "filterEmail", type: sql.NVarChar, value: filterEmail });
    }
    if (action) {
      query += " AND action = @action";
      queryParams.push({ name: "action", type: sql.NVarChar, value: action });
    }
    if (module) {
      query += " AND module = @module";
      queryParams.push({ name: "module", type: sql.NVarChar, value: module });
    }

    query += " ORDER BY createdAt DESC";

    const request = pool.request();
    queryParams.forEach(param => {
      request.input(param.name, param.type, param.value);
    });

    const result = await request.query(query);
    return result.recordset.map(log => ({
      id: log.id,
      userEmail: log.userEmail,
      action: log.action,
      module: log.module,
      details: JSON.parse(log.details || "{}"),
      createdByName: log.createdByName,
      createdAt: log.createdAt,
    }));
  } catch (error) {
    console.error("Error fetching logs:", error);
    throw error;
  }
};

module.exports = { saveLog, getLogs };