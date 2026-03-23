const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/RaiseRequest");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const { getEmployeeDetails, sendEmailNotification } = require("../email/emailService");
const axios = require("axios");
const cors = require("cors");

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: "./Uploads/",
  filename: (req, file, cb) => {
    cb(null, Date.now() + path.extname(file.originalname));
  },
});

const upload = multer({
  storage: storage,
  limits: { fileSize: 5000000 },
  fileFilter: (req, file, cb) => {
    const filetypes = /jpeg|jpg|png|pdf/;
    const extname = filetypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = filetypes.test(file.mimetype);
    if (extname && mimetype) {
      return cb(null, true);
    }
    cb("Error: Images and PDFs only!");
  },
}).single("document"); // Only allow 'document' field

// getVendorDetails function
const getVendorDetails = async (accountId) => {
  try {
    const response = await axios.get("https://backapi.pragyacode.com/Vendor/GetVendor");
    const vendors = response.data.Data || [];
    console.log("Fetched vendors:", vendors);
    console.log("Looking for accountId:", accountId, "Type:", typeof accountId);

    const vendor = vendors.find(v => v.id === parseInt(accountId));
    if (vendor) {
      console.log("Found vendor:", vendor);
      return { 
        vendorCode: vendor.VendorCode || "N/A",
        vendorName: vendor.VendorName || "N/A"
      };
    } else {
      console.log("No vendor found for accountId:", accountId);
      return { vendorCode: "N/A", vendorName: "N/A" };
    }
  } catch (error) {
    console.error("Error fetching vendor details:", error);
    return { vendorCode: "N/A", vendorName: "N/A" };
  }
};

// getVendorDetailsFromDB function
const getVendorDetailsFromDB = async (accountId) => {
  try {
    console.log("Fetching vendor from DB - Raw accountId:", accountId, "Type:", typeof accountId);

    const parsedAccountId = parseInt(accountId);
    if (isNaN(parsedAccountId)) {
      console.log("Invalid accountId: Not a number after parsing");
      return { vendorCode: "N/A", vendorName: "N/A" };
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("accountId", sql.Int, parsedAccountId)
      .query(`
        SELECT VendorCode, VendorName 
        FROM vendors 
        WHERE id = @accountId
      `);

    if (result.recordset.length > 0) {
      const vendor = result.recordset[0];
      console.log("Found vendor in DB:", vendor);
      return { 
        vendorCode: vendor.VendorCode || "N/A", 
        vendorName: vendor.VendorName || "N/A" 
      };
    } else {
      console.log("No vendor found in DB for accountId:", parsedAccountId);
      return { vendorCode: "N/A", vendorName: "N/A" };
    }
  } catch (error) {
    console.error("Error fetching vendor from DB:", error);
    return { vendorCode: "N/A", vendorName: "N/A" };
  }
};

// Function to get payment request details with API and DB fallback
const getPaymentRequestDetails = async (id) => {
  try {
    const response = await axios.get("https://backapi.pragyacode.com/payment/requests");
    const requests = response.data.data || [];
    const request = requests.find(req => req.id === parseInt(id));
    if (request) {
      console.log("Found payment request in API:", request);
      return request;
    }
  } catch (error) {
    console.warn("API fetch failed, falling back to DB:", error.message);
  }

  // Fallback to database
  try {
    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .query(`
        SELECT id, 'Miscellaneous' AS type, purpose, NULL AS projectId, NULL AS remarks, amount, gst, accountId, documentPath, createdBy, status, createdAt, updatedAt, ApprovedBy, RejectedBy
        FROM miscellaneous_requests
        WHERE id = @id
        UNION ALL
        SELECT id, 'Project' AS type, NULL AS purpose, projectId, remarks, amount, gst, accountId, documentPath, createdBy, status, createdAt, updatedAt, ApprovedBy, RejectedBy
        FROM project_requests
        WHERE id = @id
      `);
    if (result.recordset.length > 0) {
      console.log("Found payment request in DB:", result.recordset[0]);
      return result.recordset[0];
    }
    console.log("No payment request found in DB for ID:", id);
    return null;
  } catch (error) {
    console.error("Error fetching payment request details from DB:", error);
    return null;
  }
};

// Function to fetch employee details for reporting manager check
const getAllEmployees = async () => {
  try {
    const response = await axios.get("https://backapi.pragyacode.com/employee/getAll");
    return response.data.data || [];
  } catch (error) {
    console.error("Error fetching employee details:", error);
    return [];
  }
};

// Create payment request
router.post("/raise-request", upload, async (req, res) => {
  try {
    console.log("Raise request received:", req.body, req.file);
    const { type, purpose, projectId, amount, gst, account, createdBy, status } = req.body;
    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';

    if (!type || !amount || !gst || !account || 
        (type === "Miscellaneous" && !purpose) || 
        (type === "Project" && !projectId)) {
      return res.status(400).json({ message: "All required fields must be provided" });
    }

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ message: "Invalid amount" });
    }
    const parsedAccount = parseInt(account);
    if (isNaN(parsedAccount)) {
      return res.status(400).json({ message: "Invalid account ID" });
    }

    const pool = await poolPromise;
    let result;

    const paymentRequest = {
      type,
      purpose: type === "Miscellaneous" ? purpose : null,
      remarks: type === "Project" ? purpose : null, // Map frontend 'purpose' to 'remarks' for Project
      projectId: type === "Project" ? projectId : null,
      amount: parsedAmount,
      gst,
      accountId: parsedAccount,
      documentPath: req.file ? req.file.path : null,
      createdBy: userEmail,
      status: status || "Pending for Approval",
    };

    if (type === "Miscellaneous") {
      result = await pool
        .request()
        .input("purpose", sql.NVarChar, purpose)
        .input("amount", sql.Decimal(10, 2), parsedAmount)
        .input("gst", sql.NVarChar, gst)
        .input("accountId", sql.Int, parsedAccount)
        .input("documentPath", sql.NVarChar, paymentRequest.documentPath)
        .input("createdBy", sql.NVarChar, userEmail)
        .input("status", sql.NVarChar, status || "Pending for Approval")
        .query(`
          INSERT INTO miscellaneous_requests (purpose, amount, gst, accountId, documentPath, createdBy, status)
          OUTPUT INSERTED.id
          VALUES (@purpose, @amount, @gst, @accountId, @documentPath, @createdBy, @status)
        `);
    } else if (type === "Project") {
      result = await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .input("remarks", sql.NVarChar, purpose || null) // Map frontend 'purpose' to 'remarks'
        .input("amount", sql.Decimal(10, 2), parsedAmount)
        .input("gst", sql.NVarChar, gst)
        .input("accountId", sql.Int, parsedAccount)
        .input("documentPath", sql.NVarChar, paymentRequest.documentPath)
        .input("createdBy", sql.NVarChar, userEmail)
        .input("status", sql.NVarChar, status || "Pending for Approval")
        .query(`
          INSERT INTO project_requests (projectId, remarks, amount, gst, accountId, documentPath, createdBy, status)
          OUTPUT INSERTED.id
          VALUES (@projectId, @remarks, @amount, @gst, @accountId, @documentPath, @createdBy, @status)
        `);
    } else {
      return res.status(400).json({ message: "Invalid type specified" });
    }

    const requestId = result.recordset[0].id;
    paymentRequest.id = requestId;

    try {
      const { vendorCode, vendorName } = await getVendorDetailsFromDB(parsedAccount);
      const subject = `PID${paymentRequest.projectId || paymentRequest.purpose || paymentRequest.remarks} - Amount ${paymentRequest.amount}`;
      const description = `
        PID: ${paymentRequest.projectId || "N/A"}
        Remarks: ${paymentRequest.remarks || "N/A"}
        Vendor Code: ${vendorCode}
        Vendor Name: ${vendorName}
        Amount: ${paymentRequest.amount}
        Status: ${paymentRequest.status}
      `;
      const employees = await getAllEmployees();
      let toEmail = userEmail;
      let ccEmail = 'pragya@pragyavani.com';

      const loggedInEmployee = employees.find(emp => emp.email === userEmail);
      if (loggedInEmployee && loggedInEmployee.reportingManager) {
        const reportingManager = employees.find(emp => emp.name === loggedInEmployee.reportingManager);
        if (reportingManager) {
          toEmail = reportingManager.email;
          console.log(`User email ${userEmail} has reporting manager ${loggedInEmployee.reportingManager}, sending to ${toEmail}`);
        }
      }

      await sendEmailNotification(
        toEmail,
        ccEmail,
        subject,
        description,
        ['manoj@pragyavani.com']
      );
      console.log("Email notification sent successfully to:", toEmail, ccEmail, 'manoj@pragyavani.com');
    } catch (emailError) {
      console.error("Failed to send email notification:", emailError);
    }

    res.status(201).json({
      message: "Payment request raised successfully",
      requestId: requestId,
      type: type
    });
  } catch (error) {
    console.error("Raise Request Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
      file: req.file,
      headers: req.headers
    });
    res.status(500).json({ message: "Failed to raise request", error: error.message });
  }
});

// Get all payment requests
router.get("/requests", async (req, res) => {
  try {
    console.log("Fetching payment requests for email:", req.query.email);
    const pool = await poolPromise;
    const result = await pool.request().query(`
      SELECT id, 'Miscellaneous' AS type, purpose, NULL AS projectId, NULL AS remarks, amount, gst, accountId, documentPath, createdBy, status, createdAt, updatedAt, ApprovedBy, RejectedBy
      FROM miscellaneous_requests
      UNION ALL
      SELECT id, 'Project' AS type, NULL AS purpose, projectId, remarks, amount, gst, accountId, documentPath, createdBy, status, createdAt, updatedAt, ApprovedBy, RejectedBy
      FROM project_requests
      ORDER BY createdAt DESC
    `);
    console.log("Payment requests fetched:", result.recordset.length, "records");
    res.status(200).json({ data: result.recordset });
  } catch (error) {
    console.error("Get Requests Error:", {
      message: error.message,
      stack: error.stack,
      queryParams: req.query,
      headers: req.headers
    });
    res.status(500).json({ message: "Failed to fetch requests", error: error.message });
  }
});

// Update payment request
router.post("/update", upload, async (req, res) => {
  try {
    console.log(`POST /payment/update received from ${req.headers.origin}`);
    const { id, type, purpose, projectId, amount, gst, account, status, createdBy } = req.body;
    const userEmail = req.headers['user-email'] || createdBy || 'unknown@pragyavani.com';
    const pool = await poolPromise;
    const documentPath = req.file ? req.file.path : req.body.existingDocumentPath;
    let result;

    // Validate ID
    const parsedId = parseInt(id);
    if (!id || isNaN(parsedId)) {
      return res.status(400).json({ message: "Valid payment request ID is required" });
    }

    // Validate type
    if (!type || (type !== "Miscellaneous" && type !== "Project")) {
      return res.status(400).json({ message: "Valid type (Miscellaneous or Project) is required" });
    }

    // Validate amount and account
    const parsedAmount = parseFloat(amount || 0);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ message: "Invalid amount" });
    }
    const parsedAccount = parseInt(account || 0);
    if (isNaN(parsedAccount)) {
      return res.status(400).json({ message: "Invalid account ID" });
    }

    // Fetch existing request
    const existingRequest = await getPaymentRequestDetails(parsedId);
    console.log("Existing request for ID:", parsedId, "Request:", existingRequest);
    if (!existingRequest) {
      return res.status(404).json({ message: "Payment request not found" });
    }

    const requestCreatorEmail = createdBy || existingRequest.createdBy;
    let approvedBy = existingRequest.ApprovedBy || null;
    let rejectedBy = existingRequest.RejectedBy || null;

    if (status === "Approved" && existingRequest.status !== "Approved") {
      approvedBy = userEmail;
      rejectedBy = null;
    } else if (status === "Rejected" && existingRequest.status !== "Rejected") {
      rejectedBy = userEmail;
      approvedBy = null;
    } else if (status !== "Approved" && status !== "Rejected") {
      approvedBy = null;
      rejectedBy = null;
    }

    if (type === "Miscellaneous") {
      result = await pool
        .request()
        .input("id", sql.Int, parsedId)
        .input("purpose", sql.NVarChar, purpose || existingRequest.purpose)
        .input("amount", sql.Decimal(10, 2), parsedAmount)
        .input("gst", sql.NVarChar, gst || existingRequest.gst)
        .input("accountId", sql.Int, parsedAccount)
        .input("documentPath", sql.NVarChar, documentPath)
        .input("status", sql.NVarChar, status || existingRequest.status)
        .input("createdBy", sql.NVarChar, requestCreatorEmail)
        .input("ApprovedBy", sql.NVarChar, approvedBy)
        .input("RejectedBy", sql.NVarChar, rejectedBy)
        .query(`
          UPDATE miscellaneous_requests 
          SET purpose = @purpose, 
              amount = @amount, 
              gst = @gst, 
              accountId = @accountId,
              documentPath = @documentPath,
              status = @status,
              createdBy = @createdBy,
              ApprovedBy = @ApprovedBy,
              RejectedBy = @RejectedBy,
              updatedAt = GETDATE()
          WHERE id = @id
        `);
    } else if (type === "Project") {
      result = await pool
        .request()
        .input("id", sql.Int, parsedId)
        .input("projectId", sql.NVarChar, projectId || existingRequest.projectId)
        .input("remarks", sql.NVarChar, purpose || existingRequest.remarks || null) // Map frontend 'purpose' to 'remarks'
        .input("amount", sql.Decimal(10, 2), parsedAmount)
        .input("gst", sql.NVarChar, gst || existingRequest.gst)
        .input("accountId", sql.Int, parsedAccount)
        .input("documentPath", sql.NVarChar, documentPath)
        .input("status", sql.NVarChar, status || existingRequest.status)
        .input("createdBy", sql.NVarChar, requestCreatorEmail)
        .input("ApprovedBy", sql.NVarChar, approvedBy)
        .input("RejectedBy", sql.NVarChar, rejectedBy)
        .query(`
          UPDATE project_requests 
          SET projectId = @projectId, 
              remarks = @remarks,
              amount = @amount, 
              gst = @gst, 
              accountId = @accountId,
              documentPath = @documentPath,
              status = @status,
              createdBy = @createdBy,
              ApprovedBy = @ApprovedBy,
              RejectedBy = @RejectedBy,
              updatedAt = GETDATE()
          WHERE id = @id
        `);
    }

    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({ message: "Payment request not found in database" });
    }

    // Fetch updated request for email notification
    const updatedRequest = await getPaymentRequestDetails(parsedId);
    if (updatedRequest && existingRequest.status !== updatedRequest.status) {
      const { vendorCode, vendorName } = await getVendorDetailsFromDB(parsedAccount || existingRequest.accountId);
      const subject = `PID${updatedRequest.projectId || updatedRequest.purpose} - Amount ${updatedRequest.amount}`;
      const description = `
        PID: ${updatedRequest.projectId || "N/A"}
        Remarks: ${updatedRequest.remarks || "N/A"}
        Vendor Code: ${vendorCode}
        Vendor Name: ${vendorName}
        Amount: ${updatedRequest.amount}
        Status: ${updatedRequest.status}
        ${updatedRequest.ApprovedBy ? `Approved By: ${updatedRequest.ApprovedBy}` : ''}
        ${updatedRequest.RejectedBy ? `Rejected By: ${updatedRequest.RejectedBy}` : ''}
      `;
      const employees = await getAllEmployees();
      let toEmail = requestCreatorEmail;
      let ccEmail = 'pragya@pragyavani.com';

      const creatorEmployee = employees.find(emp => emp.email === requestCreatorEmail);
      if (creatorEmployee && creatorEmployee.reportingManager) {
        const reportingManager = employees.find(emp => emp.name === creatorEmployee.reportingManager);
        if (reportingManager) {
          toEmail = reportingManager.email;
          console.log(`User email ${requestCreatorEmail} has reporting manager ${creatorEmployee.reportingManager}, sending to ${toEmail}`);
        }
      }

      await sendEmailNotification(
        toEmail,
        ccEmail,
        subject,
        description,
        ['manoj@pragyavani.com']
      );
      console.log("Email notification sent successfully to:", toEmail, ccEmail, 'manoj@pragyavani.com');
    }

    res.status(200).json({ message: "Payment request updated successfully" });
  } catch (error) {
    console.error("Update Request Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
      file: req.file,
      queryParams: req.query,
      headers: req.headers
    });
    res.status(500).json({ message: "Failed to update request", error: error.message });
  }
});

// Delete payment request
router.post("/delete", async (req, res) => {
  try {
    console.log(`POST /payment/delete received from ${req.headers.origin}`);
    const { id, type } = req.body;

    // Validate ID
    const parsedId = parseInt(id);
    if (!id || isNaN(parsedId)) {
      return res.status(400).json({ message: "Valid payment request ID is required" });
    }

    // Validate type
    if (!type || (type !== "Miscellaneous" && type !== "Project")) {
      return res.status(400).json({ message: "Valid type (Miscellaneous or Project) is required" });
    }

    const pool = await poolPromise;
    const tableName = type === "Miscellaneous" ? "miscellaneous_requests" : "project_requests";
    const result = await pool
      .request()
      .input("id", sql.Int, parsedId)
      .query(`DELETE FROM ${tableName} WHERE id = @id`);

    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({ message: "Payment request not found in database" });
    }

    const existingRequest = await getPaymentRequestDetails(parsedId);
    if (existingRequest) {
      const { vendorCode, vendorName } = await getVendorDetailsFromDB(existingRequest.accountId);
      const subject = `PID${existingRequest.projectId || existingRequest.purpose} - Deleted`;
      const description = `
        PID: ${existingRequest.projectId || "N/A"}
        Remarks: ${existingRequest.remarks || "N/A"}
        Vendor Code: ${vendorCode}
        Vendor Name: ${vendorName}
        Amount: ${existingRequest.amount}
        Status: Deleted
      `;
      const employees = await getAllEmployees();
      let toEmail = existingRequest.createdBy;
      let ccEmail = 'pragya@pragyavani.com';

      const loggedInEmployee = employees.find(emp => emp.email === existingRequest.createdBy);
      if (loggedInEmployee && loggedInEmployee.reportingManager) {
        const reportingManager = employees.find(emp => emp.name === loggedInEmployee.reportingManager);
        if (reportingManager) {
          toEmail = reportingManager.email;
          console.log(`User email ${existingRequest.createdBy} has reporting manager ${loggedInEmployee.reportingManager}, sending to ${toEmail}`);
        }
      }

      await sendEmailNotification(
        toEmail,
        ccEmail,
        subject,
        description,
        ['manoj@pragyavani.com']
      );
      console.log("Email notification sent successfully to:", toEmail, ccEmail, 'manoj@pragyavani.com');
    }

    res.status(200).json({ message: "Payment request deleted successfully" });
  } catch (error) {
    console.error("Delete Request Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
      headers: req.headers
    });
    res.status(500).json({ message: "Failed to delete request", error: error.message });
  }
});

// Serve uploaded documents
router.get("/document/:filename", (req, res) => {
  const filePath = path.join(__dirname, "../Uploads", req.params.filename);
  res.sendFile(filePath, (err) => {
    if (err) {
      res.status(404).json({ message: "Document not found" });
    }
  });
});

module.exports = router;