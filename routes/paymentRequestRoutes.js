const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/RaiseRequest");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const { getCreatedByName, getReportingManagerEmail, sendEmailNotification } = require("../email/emailService");
const axios = require("axios");
const cors = require("cors");
const { saveLog } = require("../utils/logs"); // Import saveLog

// Configure multer for file uploads - changed to support multiple files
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
}).array("documents", 5); // Changed from single("document") to array("documents", 5) to support up to 5 files

// getVendorDetails function
const getVendorDetails = async (accountId) => {
  try {
    const response = await axios.get("http://localhost:8005/Vendor/GetVendor");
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

// getPaymentRequestDetails function
const getPaymentRequestDetails = async (id) => {
  try {
    const response = await axios.get("http://localhost:8005/payment/requests");
    const requests = response.data.data || [];
    const request = requests.find(req => req.id === parseInt(id));
    if (request) {
      console.log("Found payment request in API:", request);
      return request;
    }
  } catch (error) {
    console.warn("API fetch failed, falling back to DB:", error.message);
  }
  try {
    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .query(`
        SELECT id, 'Miscellaneous' AS type, purpose, NULL AS projectId, NULL AS remarks, amount, gst, accountId, documentPaths, createdBy, status, createdAt, updatedAt, ApprovedBy, RejectedBy
        FROM miscellaneous_requests
        WHERE id = @id
        UNION ALL
        SELECT id, 'Project' AS type, NULL AS purpose, projectId, remarks, amount, gst, accountId, documentPaths, createdBy, status, createdAt, updatedAt, ApprovedBy, RejectedBy
        FROM project_requests
        WHERE id = @id
      `);
    if (result.recordset.length > 0) {
      console.log("Found payment request in DB:", result.recordset[0]);
      // Parse documentPaths if it's a JSON string
      const request = result.recordset[0];
      if (request.documentPaths && typeof request.documentPaths === 'string') {
        try {
          request.documentPaths = JSON.parse(request.documentPaths);
        } catch (e) {
          // If parsing fails, keep as is or convert to array with single value
          request.documentPaths = [request.documentPaths];
        }
      }
      return request;
    }
    console.log("No payment request found in DB for ID:", id);
    return null;
  } catch (error) {
    console.error("Error fetching payment request details from DB:", error);
    return null;
  }
};

// Create payment request
router.post("/raise-request", upload, async (req, res) => {
  try {
    console.log("Raise request received:", req.body, req.files);
    const { type, purpose, remarks, projectId, amount, gst, account, createdBy, status } = req.body;
    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);
    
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
    
    // Process multiple uploaded files
    const documentPaths = req.files ? req.files.map(file => file.path) : [];
    const documentPathsJson = JSON.stringify(documentPaths);
    
    const paymentRequest = {
      type,
      purpose: type === "Miscellaneous" ? purpose : null,
      remarks: type === "Project" ? remarks : null,
      projectId: type === "Project" ? projectId : null,
      amount: parsedAmount,
      gst,
      accountId: parsedAccount,
      documentPaths: documentPathsJson, // Changed from documentPath to documentPaths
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
        .input("documentPaths", sql.NVarChar, documentPathsJson) // Changed from documentPath
        .input("createdBy", sql.NVarChar, userEmail)
        .input("status", sql.NVarChar, status || "Pending for Approval")
        .query(`
          INSERT INTO miscellaneous_requests (purpose, amount, gst, accountId, documentPaths, createdBy, status)
          OUTPUT INSERTED.id
          VALUES (@purpose, @amount, @gst, @accountId, @documentPaths, @createdBy, @status)
        `);
    } else if (type === "Project") {
      result = await pool
        .request()
        .input("projectId", sql.NVarChar, projectId)
        .input("remarks", sql.NVarChar, remarks || null)
        .input("amount", sql.Decimal(10, 2), parsedAmount)
        .input("gst", sql.NVarChar, gst)
        .input("accountId", sql.Int, parsedAccount)
        .input("documentPaths", sql.NVarChar, documentPathsJson) // Changed from documentPath
        .input("createdBy", sql.NVarChar, userEmail)
        .input("status", sql.NVarChar, status || "Pending for Approval")
        .query(`
          INSERT INTO project_requests (projectId, remarks, amount, gst, accountId, documentPaths, createdBy, status)
          OUTPUT INSERTED.id
          VALUES (@projectId, @remarks, @amount, @gst, @accountId, @documentPaths, @createdBy, @status)
        `);
    } else {
      return res.status(400).json({ message: "Invalid type specified" });
    }
    
    const requestId = result.recordset[0].id;
    paymentRequest.id = requestId;
    
    // Log the create action
    await saveLog(req, "CREATE_PAYMENT_REQUEST", "RaiseRequest", {
      requestId,
      type,
      purpose: paymentRequest.purpose,
      remarks: paymentRequest.remarks,
      projectId: paymentRequest.projectId,
      amount: paymentRequest.amount,
      accountId: paymentRequest.accountId,
      status: paymentRequest.status,
      documentCount: documentPaths.length,
    });
    
    // First email notification (to reporting manager)
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = [
      userEmail,
      "pragya@pragyavani.com",
      "manoj@pragyavani.com"
    ].filter((email, index, self) => email && self.indexOf(email) === index); // Remove duplicates and nulls
    
    const { vendorCode, vendorName } = await getVendorDetailsFromDB(parsedAccount);
    
    // Create document links for email
    const documentLinks = documentPaths.map((path, index) => {
      const filename = path.split('/').pop();
      return `<a href="http://localhost:8005/payment/document/${filename}">Document ${index + 1}</a>`;
    }).join('<br>');
    
    const subject = `New Payment Request: PID - ${paymentRequest.projectId || paymentRequest.purpose} - Amount ${paymentRequest.amount}`;
    const description = `
      Request ID: ${requestId}
      Type: ${paymentRequest.type}
      PID: ${paymentRequest.projectId || "N/A"}
      Purpose: ${paymentRequest.purpose || "N/A"}
      Remarks: ${paymentRequest.remarks || "N/A"}
      Vendor Code: ${vendorCode}
      Vendor Name: ${vendorName}
      Amount: ${paymentRequest.amount}
      GST: ${paymentRequest.gst}
      Status: ${paymentRequest.status}
      Created By: ${createdByName || "N/A"}
      Documents: ${documentLinks || "No documents uploaded"}
      <br>
      <div style="text-align:center;"><a href="https://admin.pragyacode.com/expense" style="display:inline-block;padding:10px 20px;background-color:#4CAF50;color:white;text-decoration:none;border-radius:5px;">Approve</a></div>
    `;
    
    await sendEmailNotification(to, cc, subject, description);
    
    // Additional email notification (to account@pragyavani.com)
    const approvalTo = "account@pragyavani.com";
    const approvalCC = ["manoj@pragyavani.com", "pragya@pragyavani.com", userEmail].filter(Boolean);
    const approvalSubject = `Payment Request Created: PID${paymentRequest.projectId || paymentRequest.purpose} by ${getCreatedByName(userEmail)} - Amount ${paymentRequest.amount}`;
    const approvalDescription = `
      Request ID: ${requestId}
      Type: ${paymentRequest.type}
      PID: ${paymentRequest.projectId || "N/A"}
      Purpose: ${paymentRequest.purpose || "N/A"}
      Remarks: ${paymentRequest.remarks || "N/A"}
      Vendor Code: ${vendorCode}
      Vendor Name: ${vendorName}
      Amount: ${paymentRequest.amount}
      GST: ${paymentRequest.gst}
      Status: ${paymentRequest.status}
      Created By: ${getCreatedByName(userEmail) || "N/A"}
      Documents: ${documentLinks || "No documents uploaded"}
      <br>
      <div style="text-align:center;"><a href="https://admin.pragyacode.com/expense" style="display:inline-block;padding:10px 20px;background-color:#4CAF50;color:white;text-decoration:none;border-radius:5px;">Approve</a></div>
    `;
    
    await sendEmailNotification(approvalTo, [], approvalSubject, approvalDescription, approvalCC);
    
    res.status(201).json({
      message: "Payment request raised successfully",
      requestId: requestId,
      type: type,
      documentPaths: documentPaths // Return the document paths
    });
  } catch (error) {
    // Log the failed create action
    await saveLog(req, "CREATE_PAYMENT_REQUEST_FAILED", "RaiseRequest", {
      type: req.body.type,
      purpose: req.body.purpose,
      remarks: req.body.remarks,
      projectId: req.body.projectId,
      amount: req.body.amount,
      accountId: req.body.account,
      status: req.body.status,
      error: error.message,
    });
    console.error("Raise Request Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
      files: req.files,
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
      SELECT id, 'Miscellaneous' AS type, purpose, NULL AS projectId, NULL AS remarks, amount, gst, accountId, documentPaths, createdBy, status, createdAt, updatedAt, ApprovedBy, RejectedBy
      FROM miscellaneous_requests
      UNION ALL
      SELECT id, 'Project' AS type, NULL AS purpose, projectId, remarks, amount, gst, accountId, documentPaths, createdBy, status, createdAt, updatedAt, ApprovedBy, RejectedBy
      FROM project_requests
      ORDER BY createdAt DESC
    `);
    
    // Parse documentPaths for each request
    const requests = result.recordset.map(request => {
      if (request.documentPaths && typeof request.documentPaths === 'string') {
        try {
          request.documentPaths = JSON.parse(request.documentPaths);
        } catch (e) {
          // If parsing fails, keep as is or convert to array with single value
          request.documentPaths = [request.documentPaths];
        }
      }
      return request;
    });
    
    console.log("Payment requests fetched:", requests.length, "records");
    
    // Log the fetch action
    await saveLog(req, "FETCH_ALL_PAYMENT_REQUESTS", "RaiseRequest", {
      email: req.query.email,
      recordCount: requests.length,
    });
    
    res.status(200).json({ data: requests });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_PAYMENT_REQUESTS_FAILED", "RaiseRequest", {
      email: req.query.email,
      error: error.message,
    });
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
    const { id, type, purpose, remarks, projectId, amount, gst, account, status, createdBy, existingDocumentPaths } = req.body;
    const userEmail = req.headers['user-email'] || createdBy || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);
    const pool = await poolPromise;
    
    // Process multiple uploaded files
    let documentPaths = [];
    
    // Parse existing document paths if provided
    if (existingDocumentPaths) {
      try {
        documentPaths = JSON.parse(existingDocumentPaths);
      } catch (e) {
        documentPaths = [];
      }
    }
    
    // Add new uploaded files
    if (req.files && req.files.length > 0) {
      const newPaths = req.files.map(file => file.path);
      documentPaths = [...documentPaths, ...newPaths];
    }
    
    const documentPathsJson = JSON.stringify(documentPaths);
    
    let result;
    const parsedId = parseInt(id);
    
    if (!id || isNaN(parsedId)) {
      return res.status(400).json({ message: "Valid payment request ID is required" });
    }
    
    if (!type || (type !== "Miscellaneous" && type !== "Project")) {
      return res.status(400).json({ message: "Valid type (Miscellaneous or Project) is required" });
    }
    
    const parsedAmount = parseFloat(amount || 0);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ message: "Invalid amount" });
    }
    
    const parsedAccount = parseInt(account || 0);
    if (isNaN(parsedAccount)) {
      return res.status(400).json({ message: "Invalid account ID" });
    }
    
    const existingRequest = await getPaymentRequestDetails(parsedId);
    console.log("Existing request for ID:", parsedId, "Request:", existingRequest);
    
    if (!existingRequest) {
      await saveLog(req, "UPDATE_PAYMENT_REQUEST", "RaiseRequest", {
        requestId: parsedId,
        type,
        found: false,
      });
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
        .input("documentPaths", sql.NVarChar, documentPathsJson) // Changed from documentPath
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
              documentPaths = @documentPaths,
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
        .input("remarks", sql.NVarChar, remarks || existingRequest.remarks || null)
        .input("amount", sql.Decimal(10, 2), parsedAmount)
        .input("gst", sql.NVarChar, gst || existingRequest.gst)
        .input("accountId", sql.Int, parsedAccount)
        .input("documentPaths", sql.NVarChar, documentPathsJson) // Changed from documentPath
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
              documentPaths = @documentPaths,
              status = @status,
              createdBy = @createdBy,
              ApprovedBy = @ApprovedBy,
              RejectedBy = @RejectedBy,
              updatedAt = GETDATE()
          WHERE id = @id
        `);
    }
    
    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_PAYMENT_REQUEST", "RaiseRequest", {
        requestId: parsedId,
        type,
        found: false,
      });
      return res.status(404).json({ message: "Payment request not found in database" });
    }
    
    // Log the update action
    await saveLog(req, "UPDATE_PAYMENT_REQUEST", "RaiseRequest", {
      requestId: parsedId,
      type,
      purpose: purpose || existingRequest.purpose,
      remarks: remarks || existingRequest.remarks,
      projectId: projectId || existingRequest.projectId,
      amount: parsedAmount,
      accountId: parsedAccount,
      status: status || existingRequest.status,
      documentCount: documentPaths.length,
      found: true,
    });
    
    const updatedRequest = await getPaymentRequestDetails(parsedId);
    
    if (updatedRequest && existingRequest.status !== updatedRequest.status) {
      // Prepare email recipients for status change notification
      const reportingManagerEmail = await getReportingManagerEmail(requestCreatorEmail, pool);
      const to = reportingManagerEmail || requestCreatorEmail; // Fallback to creator's email
      const cc = reportingManagerEmail ? [requestCreatorEmail] : []; // CC creator if manager exists
      
      // Email notification for status change
      const { vendorCode, vendorName } = await getVendorDetailsFromDB(parsedAccount || existingRequest.accountId);
      
      // Create document links for email
      const documentLinks = updatedRequest.documentPaths && updatedRequest.documentPaths.length > 0
        ? updatedRequest.documentPaths.map((path, index) => {
            const filename = path.split('/').pop();
            return `<a href="http://localhost:8005/payment/document/${filename}">Document ${index + 1}</a>`;
          }).join('<br>')
        : "No documents uploaded";
      
      const subject = `Payment Request Updated: PID${updatedRequest.projectId || updatedRequest.purpose} by ${getCreatedByName(requestCreatorEmail)} - Amount ${updatedRequest.amount}`;
      const description = `
        Request ID: ${updatedRequest.id}
        Type: ${updatedRequest.type}
        PID: ${updatedRequest.projectId || "N/A"}
        Purpose: ${updatedRequest.purpose || "N/A"}
        Remarks: ${updatedRequest.remarks || "N/A"}
        Vendor Code: ${vendorCode}
        Vendor Name: ${vendorName}
        Amount: ${updatedRequest.amount}
        GST: ${updatedRequest.gst}
        Status: ${updatedRequest.status}
        ${updatedRequest.ApprovedBy ? `Approved By: ${getCreatedByName(updatedRequest.ApprovedBy)}` : ''}
        ${updatedRequest.RejectedBy ? `Rejected By: ${getCreatedByName(updatedRequest.RejectedBy)}` : ''}
        Created By: ${getCreatedByName(requestCreatorEmail) || "N/A"}
        Documents: ${documentLinks}
      `;
      
      await sendEmailNotification(to, cc, subject, description);
      
      // Additional email notification for "Approved" status to specific recipients
      if (updatedRequest.status === "Approved") {
        const approvalTo = "account@pragyavani.com";
        const approvalCC = ["manoj@pragyavani.com", "pragya@pragyavani.com", requestCreatorEmail].filter(Boolean);
        const approvalSubject = `Payment Request Approved: PID${updatedRequest.projectId || updatedRequest.purpose} by ${getCreatedByName(requestCreatorEmail)} - Amount ${updatedRequest.amount}`;
        const approvalDescription = `
          Request ID: ${updatedRequest.id}
          Type: ${updatedRequest.type}
          PID: ${updatedRequest.projectId || "N/A"}
          Purpose: ${updatedRequest.purpose || "N/A"}
          Remarks: ${updatedRequest.remarks || "N/A"}
          Vendor Code: ${vendorCode}
          Vendor Name: ${vendorName}
          Amount: ${updatedRequest.amount}
          GST: ${updatedRequest.gst}
          Status: ${updatedRequest.status}
          Approved By: ${getCreatedByName(updatedRequest.ApprovedBy) || "N/A"}
          Created By: ${getCreatedByName(requestCreatorEmail) || "N/A"}
          Documents: ${documentLinks}
          <br>
          <div style="text-align:center;"><a href="https://admin.pragyacode.com/account" style="display:inline-block;padding:10px 20px;background-color:#4CAF50;color:white;text-decoration:none;border-radius:5px;">Pay Now</a></div>
        `;
        
        await sendEmailNotification(approvalTo, [], approvalSubject, approvalDescription, approvalCC);
      }
    }
    
    res.status(200).json({ 
      message: "Payment request updated successfully",
      documentPaths: documentPaths // Return the updated document paths
    });
  } catch (error) {
    // Log the failed update action
    await saveLog(req, "UPDATE_PAYMENT_REQUEST_FAILED", "RaiseRequest", {
      requestId: req.body.id,
      type: req.body.type,
      purpose: req.body.purpose,
      remarks: req.body.remarks,
      projectId: req.body.projectId,
      amount: req.body.amount,
      accountId: req.body.account,
      status: req.body.status,
      error: error.message,
    });
    console.error("Update Request Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
      files: req.files,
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
    const { id, type, deletedBy } = req.body;
    const userEmail = deletedBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);
    const parsedId = parseInt(id);
    
    if (!id || isNaN(parsedId)) {
      return res.status(400).json({ message: "Valid payment request ID is required" });
    }
    
    if (!type || (type !== "Miscellaneous" && type !== "Project")) {
      return res.status(400).json({ message: "Valid type (Miscellaneous or Project) is required" });
    }
    
    const existingRequest = await getPaymentRequestDetails(parsedId);
    
    if (!existingRequest) {
      await saveLog(req, "DELETE_PAYMENT_REQUEST", "RaiseRequest", {
        requestId: parsedId,
        type,
        found: false,
      });
      return res.status(404).json({ message: "Payment request not found" });
    }
    
    const pool = await poolPromise;
    const tableName = type === "Miscellaneous" ? "miscellaneous_requests" : "project_requests";
    const result = await pool
      .request()
      .input("id", sql.Int, parsedId)
      .query(`DELETE FROM ${tableName} WHERE id = @id`);
    
    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_PAYMENT_REQUEST", "RaiseRequest", {
        requestId: parsedId,
        type,
        found: false,
      });
      return res.status(404).json({ message: "Payment request not found in database" });
    }
    
    // Log the delete action
    await saveLog(req, "DELETE_PAYMENT_REQUEST", "RaiseRequest", {
      requestId: parsedId,
      type,
      purpose: existingRequest.purpose,
      remarks: existingRequest.remarks,
      projectId: existingRequest.projectId,
      amount: existingRequest.amount,
      accountId: existingRequest.accountId,
      documentCount: existingRequest.documentPaths ? existingRequest.documentPaths.length : 0,
      found: true,
    });
    
    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(existingRequest.createdBy, pool);
    const to = reportingManagerEmail || existingRequest.createdBy; // Fallback to creator's email
    const cc = reportingManagerEmail ? [existingRequest.createdBy] : []; // CC creator if manager exists
    
    // Email notification
    const { vendorCode, vendorName } = await getVendorDetailsFromDB(existingRequest.accountId);
    
    // Create document links for email
    const documentLinks = existingRequest.documentPaths && existingRequest.documentPaths.length > 0
      ? existingRequest.documentPaths.map((path, index) => {
          const filename = path.split('/').pop();
          return `<a href="http://localhost:8005/payment/document/${filename}">Document ${index + 1}</a>`;
        }).join('<br>')
      : "No documents uploaded";
    
    const subject = `Payment Request Deleted: PID - ${existingRequest.projectId || existingRequest.purpose} by ${createdByName}`;
    const description = `
      Request ID: ${existingRequest.id}
      Type: ${existingRequest.type}
      PID: ${existingRequest.projectId || "N/A"}
      Purpose: ${existingRequest.purpose || "N/A"}
      Remarks: ${existingRequest.remarks || "N/A"}
      Vendor Code: ${vendorCode}
      Vendor Name: ${vendorName}
      Amount: ${existingRequest.amount}
      GST: ${existingRequest.gst}
      Status: Deleted
      Created By: ${getCreatedByName(existingRequest.createdBy) || "N/A"}
      Deleted By: ${createdByName || "N/A"}
      Documents: ${documentLinks}
    `;
    
    await sendEmailNotification(to, cc, subject, description);
    
    res.status(200).json({ message: "Payment request deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_PAYMENT_REQUEST_FAILED", "RaiseRequest", {
      requestId: req.body.id,
      type: req.body.type,
      error: error.message,
    });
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
router.get("/document/:filename", async (req, res) => {
  try {
    const filePath = path.join(__dirname, "../Uploads", req.params.filename);
    // Log the document fetch action
    await saveLog(req, "FETCH_DOCUMENT", "RaiseRequest", {
      filename: req.params.filename,
      found: true,
    });
    res.sendFile(filePath, (err) => {
      if (err) {
        throw err;
      }
    });
  } catch (error) {
    // Log the failed document fetch
    await saveLog(req, "FETCH_DOCUMENT_FAILED", "RaiseRequest", {
      filename: req.params.filename,
      found: false,
      error: error.message,
    });
    res.status(404).json({ message: "Document not found" });
  }
});

module.exports = router;