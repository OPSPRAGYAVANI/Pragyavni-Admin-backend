const express = require("express");
const poolPromise = require("../models/Quotation"); // Adjust path as needed
const router = express.Router();
const { sendEmailNotification } = require("../email/emailService");
const sql = require("mssql");
const { saveLog } = require("../utils/logs"); // Import saveLog

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return 'N/A';
  return email.split('@')[0];
};

// Function to fetch reporting manager's email
const getReportingManagerEmail = async (userEmail, pool) => {
  try {
    const result = await pool
      .request()
      .input("email", sql.NVarChar, userEmail)
      .query(`
        SELECT reportingManager
        FROM employees
        WHERE email = @email
      `);

    if (result.recordset.length === 0) {
      console.warn(`No employee found for email: ${userEmail}`);
      return null;
    }

    const reportingManagerName = result.recordset[0].reportingManager;
    if (!reportingManagerName) {
      console.warn(`No reporting manager for ${userEmail}`);
      return null;
    }

    const managerResult = await pool
      .request()
      .input("name", sql.NVarChar, reportingManagerName)
      .query(`
        SELECT email
        FROM employees
        WHERE name = @name
      `);

    if (managerResult.recordset.length === 0) {
      console.warn(`No employee found for reporting manager: ${reportingManagerName}`);
      return null;
    }

    return managerResult.recordset[0].email;
  } catch (error) {
    console.error("Error fetching reporting manager:", error);
    return null;
  }
};

// Add a new quotation
router.post("/addquotation", async (req, res) => {
  try {
    const {
      QuotationDate,
      QuotationNo,
      CustomerName,
      ContactDetails,
      EmailId,
      ContactNo,
      WorkLocation,
      WorkType,
      Terms,
      Format,
      Items,
      CreatedBy,
      Reference,
      PlaceOfSupply,
      ShipTo,
      BoqData,
      Status // Added Status field
    } = req.body;

    console.log("Received payload:", req.body);

    if (
      !QuotationDate ||
      !QuotationNo ||
      !CustomerName ||
      !WorkLocation ||
      !WorkType ||
      !Format ||
      !Items
    ) {
      console.log("Validation failed: Missing required fields");
      await saveLog(req, "CREATE_QUOTATION_FAILED", "Quotation", {
        QuotationNo,
        CustomerName,
        WorkLocation,
        WorkType,
        error: "Missing required fields",
      });
      return res.status(400).json({ message: "Please fill all required fields" });
    }

    // Default Status to 1 if not provided or invalid
    const finalStatus = (Status !== undefined && Status !== null && Status !== "") ? parseInt(Status) : 1;

    const userEmail = CreatedBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);
    const itemsString = JSON.stringify(Items);
    
    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");

    const checkResult = await pool
      .request()
      .input("QuotationNo", sql.NVarChar, QuotationNo)
      .query("SELECT COUNT(*) AS count FROM quotations WHERE QuotationNo = @QuotationNo");

    if (checkResult.recordset[0].count > 0) {
      await saveLog(req, "CREATE_QUOTATION_FAILED", "Quotation", {
        QuotationNo,
        CustomerName,
        error: "Quotation number already exists",
      });
      return res.status(400).json({ message: "Quotation number already exists" });
    }

    const result = await pool
      .request()
      .input("QuotationDate", QuotationDate)
      .input("QuotationNo", QuotationNo)
      .input("CustomerName", CustomerName)
      .input("ContactDetails", ContactDetails || null)
      .input("EmailId", EmailId || null)
      .input("ContactNo", ContactNo || null)
      .input("WorkLocation", WorkLocation)
      .input("WorkType", WorkType)
      .input("Terms", Terms || null)
      .input("Format", Format)
      .input("Items", itemsString)
      .input("CreatedBy", userEmail)
      .input("Reference", Reference || null)
      .input("PlaceOfSupply", PlaceOfSupply || null)
      .input("ShipTo", ShipTo || null)
      .input("BoqData", BoqData || null)
      .input("Status", finalStatus) // Added Status input
      .query(`
        INSERT INTO quotations (QuotationDate, QuotationNo, CustomerName, ContactDetails, EmailId, ContactNo, WorkLocation, WorkType, Terms, Format, Items, CreatedBy, Reference, PlaceOfSupply, ShipTo, BoqData, Status)
        OUTPUT INSERTED.id
        VALUES (@QuotationDate, @QuotationNo, @CustomerName, @ContactDetails, @EmailId, @ContactNo, @WorkLocation, @WorkType, @Terms, @Format, @Items, @CreatedBy, @Reference, @PlaceOfSupply, @ShipTo, @BoqData, @Status)
      `);

    await saveLog(req, "CREATE_QUOTATION", "Quotation", {
      id: result.recordset[0].id,
      QuotationNo,
      CustomerName,
      Status: finalStatus,
    });

    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];

    try {
      const subject = `New Quotation Added: ${QuotationNo}`;
      const description = `Quotation Date: ${QuotationDate || 'N/A'}\nQuotation No: ${QuotationNo || 'N/A'}\nCustomer Name: ${CustomerName || 'N/A'}\nStatus: ${finalStatus === 1 ? 'Active' : 'Lost'}\nCreated By: ${createdByName || 'N/A'}\nQuotation ID: ${result.recordset[0].id}`;
      await sendEmailNotification(to, cc, subject, description);
    } catch (emailError) {
      console.error("Error sending email notification:", emailError.message);
      await saveLog(req, "SEND_EMAIL_NOTIFICATION_FAILED", "Quotation", {
        id: result.recordset[0].id,
        QuotationNo,
        error: emailError.message,
      });
    }

    res.status(201).json({
      message: "Quotation added successfully!",
      data: { id: result.recordset[0].id, CreatedBy: userEmail, Status: finalStatus, ...req.body },
    });
  } catch (error) {
    await saveLog(req, "CREATE_QUOTATION_FAILED", "Quotation", {
      QuotationNo: req.body.QuotationNo,
      error: error.message,
    });
    console.error("Error adding quotation:", error);
    res.status(500).json({ message: "Failed to add quotation", error: error.message });
  }
});

// Get all quotations
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");
    const result = await pool.request().query("SELECT * FROM quotations");
    const parsedQuotations = result.recordset.map((q) => ({
      ...q,
      Items: JSON.parse(q.Items),
    }));

    await saveLog(req, "FETCH_ALL_QUOTATIONS", "Quotation", {
      recordCount: result.recordset.length,
    });

    res.status(200).json({ data: parsedQuotations });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_QUOTATIONS_FAILED", "Quotation", {
      error: error.message,
    });
    console.error("Error fetching quotations:", error);
    res.status(500).json({ message: "Failed to fetch quotations", error: error.message });
  }
});

// Get quotations by customer name
router.get("/customer/:customerName", async (req, res) => {
  try {
    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");
    const result = await pool
      .request()
      .input("customerName", req.params.customerName)
      .query("SELECT * FROM quotations WHERE CustomerName = @customerName");

    if (result.recordset.length === 0) {
      await saveLog(req, "FETCH_QUOTATIONS_BY_CUSTOMER", "Quotation", {
        customerName: req.params.customerName,
        found: false,
      });
      return res.status(404).json({ message: "No quotations found for this customer" });
    }

    const parsedRows = result.recordset.map((r) => ({
      ...r,
      Items: JSON.parse(r.Items),
    }));

    await saveLog(req, "FETCH_QUOTATIONS_BY_CUSTOMER", "Quotation", {
      customerName: req.params.customerName,
      recordCount: result.recordset.length,
      found: true,
    });

    res.status(200).json({ data: parsedRows });
  } catch (error) {
    await saveLog(req, "FETCH_QUOTATIONS_BY_CUSTOMER_FAILED", "Quotation", {
      customerName: req.params.customerName,
      error: error.message,
    });
    console.error("Error fetching quotations for customer:", error);
    res.status(500).json({ message: "Failed to fetch quotations", error: error.message });
  }
});

// Update a quotation
router.post("/updateQuotation", async (req, res) => {
  try {
    const {
      id,
      QuotationDate,
      QuotationNo,
      CustomerName,
      ContactDetails,
      EmailId,
      ContactNo,
      WorkLocation,
      WorkType,
      Terms,
      Format,
      Items,
      CreatedBy,
      Reference,
      PlaceOfSupply,
      ShipTo,
      BoqData,
      Status // Added Status
    } = req.body;

    if (!id) {
      await saveLog(req, "UPDATE_QUOTATION_FAILED", "Quotation", {
        id,
        error: "Quotation ID is required",
      });
      return res.status(400).json({ message: "Quotation ID is required" });
    }
    if (!QuotationDate || !QuotationNo || !CustomerName || !WorkLocation || !WorkType || !Format || !Items) {
      await saveLog(req, "UPDATE_QUOTATION_FAILED", "Quotation", {
        id,
        error: "Missing required fields",
      });
      return res.status(400).json({ message: "Missing required fields" });
    }

    const userEmail = CreatedBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");

    // Only update Status if it is explicitly provided in the request body
    // If it's 0 (lost), update it. If it's 1, update it. 
    // If missing/undefined, we rely on logic or leave it as is in DB if this was a partial update logic.
    // However, since the frontend sends full object usually, we check for existence.
    
    let updateQuery = `
      UPDATE quotations 
      SET QuotationDate = @QuotationDate, 
          QuotationNo = @QuotationNo, 
          CustomerName = @CustomerName,
          ContactDetails = @ContactDetails, 
          EmailId = @EmailId, 
          ContactNo = @ContactNo,
          WorkLocation = @WorkLocation, 
          WorkType = @WorkType, 
          Terms = @Terms, 
          Format = @Format, 
          Items = @Items,
          CreatedBy = @CreatedBy,
          Reference = @Reference,
          PlaceOfSupply = @PlaceOfSupply,
          ShipTo = @ShipTo,
          BoqData = @BoqData
    `;

    const request = pool.request()
      .input("id", id)
      .input("QuotationDate", QuotationDate)
      .input("QuotationNo", QuotationNo)
      .input("CustomerName", CustomerName)
      .input("ContactDetails", ContactDetails || null)
      .input("EmailId", EmailId || null)
      .input("ContactNo", ContactNo || null)
      .input("WorkLocation", WorkLocation)
      .input("WorkType", WorkType || null)
      .input("Terms", Terms || null)
      .input("Format", Format)
      .input("Items", JSON.stringify(Items))
      .input("CreatedBy", userEmail)
      .input("Reference", Reference || null)
      .input("PlaceOfSupply", PlaceOfSupply || null)
      .input("ShipTo", ShipTo || null)
      .input("BoqData", BoqData || null);

    // Handle Status specifically: if present in body, update it. 
    // If frontend sends "mark as lost" (0), it will be present. 
    if (Status !== undefined && Status !== null && Status !== "") {
      updateQuery += `, Status = @Status `;
      request.input("Status", parseInt(Status));
    }

    updateQuery += ` WHERE id = @id`;

    const result = await request.query(updateQuery);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_QUOTATION", "Quotation", {
        id,
        found: false,
      });
      return res.status(404).json({ message: "Quotation not found" });
    }

    await saveLog(req, "UPDATE_QUOTATION", "Quotation", {
      id,
      QuotationNo,
      Status: Status !== undefined ? Status : "Unchanged",
    });

    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];

    try {
      const subject = `Quotation Updated: ${QuotationNo}`;
      const statusText = (Status === 0) ? "Lost" : (Status === 1 ? "Active" : "Unchanged");
      const description = `Quotation Date: ${QuotationDate || 'N/A'}\nQuotation No: ${QuotationNo || 'N/A'}\nCustomer Name: ${CustomerName || 'N/A'}\nUpdated Status: ${statusText}\nUpdated By: ${createdByName || 'N/A'}\nQuotation ID: ${id}`;
      await sendEmailNotification(to, cc, subject, description);
    } catch (emailError) {
      console.error("Error sending email notification:", emailError.message);
      await saveLog(req, "SEND_EMAIL_NOTIFICATION_FAILED", "Quotation", {
        id,
        QuotationNo,
        error: emailError.message,
      });
    }

    res.status(200).json({
      message: "Quotation updated successfully!",
      data: { id, CreatedBy: userEmail, Status: Status, ...req.body },
    });
  } catch (error) {
    await saveLog(req, "UPDATE_QUOTATION_FAILED", "Quotation", {
      id: req.body.id,
      QuotationNo: req.body.QuotationNo,
      error: error.message,
    });
    console.error("Error updating quotation:", error);
    res.status(500).json({ 
      message: "Failed to update quotation", 
      error: error.message 
    });
  }
});

// Delete a quotation
router.post("/deleteQuotation", async (req, res) => {
  try {
    const { id } = req.body;

    if (!id) {
      await saveLog(req, "DELETE_QUOTATION_FAILED", "Quotation", {
        id,
        error: "Quotation ID is required",
      });
      return res.status(400).json({ message: "Quotation ID is required" });
    }

    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");

    const quotationResult = await pool
      .request()
      .input("id", id)
      .query(`
        SELECT QuotationDate, QuotationNo, CustomerName, ContactDetails, CreatedBy
        FROM quotations
        WHERE id = @id
      `);

    if (quotationResult.recordset.length === 0) {
      await saveLog(req, "DELETE_QUOTATION", "Quotation", {
        id,
        found: false,
      });
      return res.status(404).json({ message: "Quotation not found" });
    }

    const { QuotationDate, QuotationNo, CustomerName, ContactDetails, CreatedBy } = quotationResult.recordset[0];
    const createdByName = getCreatedByName(CreatedBy);

    const result = await pool
      .request()
      .input("id", id)
      .query("DELETE FROM quotations WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_QUOTATION", "Quotation", {
        id,
        found: false,
      });
      return res.status(404).json({ message: "Quotation not found" });
    }

    await saveLog(req, "DELETE_QUOTATION", "Quotation", {
      id,
      QuotationNo,
      CustomerName,
      found: true,
    });

    const reportingManagerEmail = await getReportingManagerEmail(CreatedBy, pool);
    const to = reportingManagerEmail || CreatedBy;
    const cc = reportingManagerEmail ? [CreatedBy] : [];

    try {
      const subject = `Quotation Deleted: ${QuotationNo}`;
      const description = `Quotation Date: ${QuotationDate || 'N/A'}\nQuotation No: ${QuotationNo || 'N/A'}\nCustomer Name: ${CustomerName || 'N/A'}\nDeleted By: ${createdByName || 'N/A'}\nQuotation ID: ${id}`;
      await sendEmailNotification(to, cc, subject, description);
    } catch (emailError) {
      console.error("Error sending email notification:", emailError.message);
      await saveLog(req, "SEND_EMAIL_NOTIFICATION_FAILED", "Quotation", {
        id,
        QuotationNo,
        error: emailError.message,
      });
    }

    res.status(200).json({ message: "Quotation deleted successfully!" });
  } catch (error) {
    await saveLog(req, "DELETE_QUOTATION_FAILED", "Quotation", {
      id: req.body.id,
      error: error.message,
    });
    console.error("Error deleting quotation:", error);
    res.status(500).json({ message: "Failed to delete quotation", error: error.message });
  }
});

// Get the latest QuotationNo for auto-generation
router.get("/latestQuotationNo", async (req, res) => {
  try {
    const pool = await poolPromise;
    if (!pool) throw new Error("Database connection pool is not initialized");
    const result = await pool
      .request()
      .query("SELECT TOP 1 QuotationNo FROM quotations ORDER BY id DESC");

    await saveLog(req, "FETCH_LATEST_QUOTATION_NO", "Quotation", {
      found: result.recordset.length > 0,
    });

    if (result.recordset.length === 0) {
      return res.status(200).json({ latestQuotationNo: null });
    }

    const latestQuotationNo = result.recordset[0].QuotationNo;
    res.status(200).json({ latestQuotationNo });
  } catch (error) {
    await saveLog(req, "FETCH_LATEST_QUOTATION_NO_FAILED", "Quotation", {
      error: error.message,
    });
    console.error("Error fetching latest quotation number:", error);
    res.status(500).json({ message: "Failed to fetch latest quotation number", error: error.message });
  }
});

module.exports = router;