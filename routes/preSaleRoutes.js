const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/PreSale");
const router = express.Router();
const { getCreatedByName, getReportingManagerEmail, sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs");

// --- Target Routes ---

// Add PreSale data
router.post("/add", async (req, res) => {
  try {
    const {
      source,
      companyName,
      personName,
      mailId,
      mobileNumber,
      designation,
      location,
      dealIn,
      requirementDetails,
      lastDiscussionDetails,
      lastDiscussionByPS,
      discussionDateTime,
      possibilityPercentage,
      nextCallSchedule,
      status,
      createdBy
    } = req.body;

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    // Validation
    if (!companyName || !personName || !mailId || !mobileNumber || !designation || !location) {
      return res.status(400).json({ message: "Please fill all required fields" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("Source", sql.NVarChar, source || null)
      .input("CompanyName", sql.NVarChar, companyName)
      .input("PersonName", sql.NVarChar, personName)
      .input("MailId", sql.NVarChar, mailId)
      .input("MobileNumber", sql.NVarChar, mobileNumber)
      .input("Designation", sql.NVarChar, designation)
      .input("Location", sql.NVarChar, location)
      .input("DealIn", sql.NVarChar, dealIn || null)
      .input("RequirementDetails", sql.NVarChar, requirementDetails || null)
      .input("LastDiscussionDetails", sql.NVarChar, lastDiscussionDetails || null)
      .input("LastDiscussionByPS", sql.NVarChar, lastDiscussionByPS || null)
      .input("DiscussionDateTime", sql.DateTime, discussionDateTime || null)
      .input("PossibilityPercentage", sql.NVarChar, possibilityPercentage || null)
      .input("NextCallSchedule", sql.DateTime, nextCallSchedule || null)
      .input("Status", sql.NVarChar, status || null)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .query(`
        INSERT INTO presale_data (
          Source, CompanyName, PersonName, MailId, MobileNumber, Designation, Location,
          DealIn, RequirementDetails, LastDiscussionDetails, LastDiscussionByPS,
          DiscussionDateTime, PossibilityPercentage, NextCallSchedule, Status, CreatedBy
        )
        OUTPUT INSERTED.FormattedPreSaleId AS PreSaleID
        VALUES (
          @Source, @CompanyName, @PersonName, @MailId, @MobileNumber, @Designation, @Location,
          @DealIn, @RequirementDetails, @LastDiscussionDetails, @LastDiscussionByPS,
          @DiscussionDateTime, @PossibilityPercentage, @NextCallSchedule, @Status, @CreatedBy
        )
      `);

    const preSaleID = result.recordset[0].PreSaleID;

    // Log the create action
    await saveLog(req, "CREATE_PRESALE", "PreSale", {
      preSaleID,
      companyName,
      personName,
      mailId,
      mobileNumber,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com']; // CC userEmail if manager exists, always include pragya and manoj

    // Email notification
    const subject = `New PreSale Data Added: ${companyName} by ${createdByName}`;
    const description = `
      PreSale ID: ${preSaleID}
      Company Name: ${companyName}
      Person Name: ${personName}
      Email: ${mailId}
      Mobile Number: ${mobileNumber}
      Designation: ${designation}
      Location: ${location}
      Source: ${source || "N/A"}
      Deal In: ${dealIn || "N/A"}
      Requirement Details: ${requirementDetails || "N/A"}
      Last Discussion Details: ${lastDiscussionDetails || "N/A"}
      Last Discussion By: ${lastDiscussionByPS || "N/A"}
      Discussion DateTime: ${discussionDateTime || "N/A"}
      Possibility Percentage: ${possibilityPercentage || "N/A"}
      Next Call Schedule: ${nextCallSchedule || "N/A"}
      Status: ${status || "N/A"}
      Created By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(201).json({
      message: "PreSale data added successfully",
      data: { 
        PreSaleID: preSaleID, 
        CreatedBy: userEmail, 
        ...req.body 
      },
    });
  } catch (error) {
    // Log the failed create action
    await saveLog(req, "CREATE_PRESALE_FAILED", "PreSale", {
      companyName: req.body.companyName,
      personName: req.body.personName,
      mailId: req.body.mailId,
      mobileNumber: req.body.mobileNumber,
      error: error.message,
    });
    console.error("Add PreSale Error:", error);
    res.status(500).json({ message: "Failed to add PreSale data", error: error.message });
  }
});

// Get all PreSale data
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM presale_data");
    const data = result.recordset || [];

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_PRESALE", "PreSale", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_PRESALE_FAILED", "PreSale", {
      error: error.message,
    });
    console.error("Get All PreSale Error:", error);
    res.status(500).json({ message: "Failed to fetch PreSale data", error: error.message });
  }
});

// Update PreSale data
router.post("/update", async (req, res) => {
  try {
    const {
      id,
      source,
      companyName,
      personName,
      mailId,
      mobileNumber,
      designation,
      location,
      dealIn,
      requirementDetails,
      lastDiscussionDetails,
      lastDiscussionByPS,
      discussionDateTime,
      possibilityPercentage,
      nextCallSchedule,
      status,
      assignedTo,
      createdBy
    } = req.body;

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!id) {
      return res.status(400).json({ message: "PreSale ID is required for update" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("Source", sql.NVarChar, source || null)
      .input("CompanyName", sql.NVarChar, companyName)
      .input("PersonName", sql.NVarChar, personName)
      .input("MailId", sql.NVarChar, mailId)
      .input("MobileNumber", sql.NVarChar, mobileNumber)
      .input("Designation", sql.NVarChar, designation)
      .input("Location", sql.NVarChar, location)
      .input("DealIn", sql.NVarChar, dealIn || null)
      .input("RequirementDetails", sql.NVarChar, requirementDetails || null)
      .input("LastDiscussionDetails", sql.NVarChar, lastDiscussionDetails || null)
      .input("LastDiscussionByPS", sql.NVarChar, lastDiscussionByPS || null)
      .input("DiscussionDateTime", sql.DateTime, discussionDateTime || null)
      .input("PossibilityPercentage", sql.NVarChar, possibilityPercentage || null)
      .input("NextCallSchedule", sql.DateTime, nextCallSchedule || null)
      .input("Status", sql.NVarChar, status || null)
      .input("AssignedTo", sql.NVarChar, assignedTo || 'Unassigned')
      .query(`
        UPDATE presale_data 
        SET Source = @Source,
            CompanyName = @CompanyName,
            PersonName = @PersonName,
            MailId = @MailId,
            MobileNumber = @MobileNumber,
            Designation = @Designation,
            Location = @Location,
            DealIn = @DealIn,
            RequirementDetails = @RequirementDetails,
            LastDiscussionDetails = @LastDiscussionDetails,
            LastDiscussionByPS = @LastDiscussionByPS,
            DiscussionDateTime = @DiscussionDateTime,
            PossibilityPercentage = @PossibilityPercentage,
            NextCallSchedule = @NextCallSchedule,
            Status = @Status,
            AssignedTo = @AssignedTo
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_PRESALE", "PreSale", {
        preSaleID: id,
        found: false,
      });
      return res.status(404).json({ message: "PreSale record not found" });
    }

    // Log the update action
    await saveLog(req, "UPDATE_PRESALE", "PreSale", {
      preSaleID: id,
      companyName,
      personName,
      mailId,
      mobileNumber,
      assignedTo: assignedTo || 'Unassigned',
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com']; // CC userEmail if manager exists, always include pragya and manoj

    // Email notification
    const subject = `PreSale Data Updated: ${companyName} by ${createdByName}`;
    const description = `
      PreSale ID: ${id}
      Company Name: ${companyName}
      Person Name: ${personName}
      Email: ${mailId}
      Mobile Number: ${mobileNumber}
      Designation: ${designation}
      Location: ${location}
      Source: ${source || "N/A"}
      Deal In: ${dealIn || "N/A"}
      Requirement Details: ${requirementDetails || "N/A"}
      Last Discussion Details: ${lastDiscussionDetails || "N/A"}
      Last Discussion By: ${lastDiscussionByPS || "N/A"}
      Discussion DateTime: ${discussionDateTime || "N/A"}
      Possibility Percentage: ${possibilityPercentage || "N/A"}
      Next Call Schedule: ${nextCallSchedule || "N/A"}
      Status: ${status || "N/A"}
      Assigned To: ${assignedTo || "Unassigned"}
      Updated By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "PreSale data updated successfully" });
  } catch (error) {
    // Log the failed update action
    await saveLog(req, "UPDATE_PRESALE_FAILED", "PreSale", {
      preSaleID: req.body.id,
      companyName: req.body.companyName,
      personName: req.body.personName,
      mailId: req.body.mailId,
      mobileNumber: req.body.mobileNumber,
      error: error.message,
    });
    console.error("Update PreSale Error:", error);
    res.status(500).json({ message: "Failed to update PreSale data", error: error.message });
  }
});

// Delete PreSale data
router.post("/delete/:id", async (req, res) => {
  try {
    const userEmail = req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;
    // Fetch PreSale data before deletion for email notification
    const preSaleResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT * FROM presale_data WHERE id = @id");

    if (preSaleResult.recordset.length === 0) {
      await saveLog(req, "DELETE_PRESALE", "PreSale", {
        preSaleID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "PreSale record not found" });
    }

    const preSaleData = preSaleResult.recordset[0];

    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM presale_data WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_PRESALE", "PreSale", {
        preSaleID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "PreSale record not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_PRESALE", "PreSale", {
      preSaleID: req.params.id,
      companyName: preSaleData.CompanyName,
      personName: preSaleData.PersonName,
      formattedPreSaleId: preSaleData.FormattedPreSaleId,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com']; // CC userEmail if manager exists, always include pragya and manoj

    // Email notification
    const subject = `PreSale Data Deleted: ${preSaleData.CompanyName} by ${createdByName}`;
    const description = `
      PreSale ID: ${preSaleData.FormattedPreSaleId}
      Company Name: ${preSaleData.CompanyName}
      Person Name: ${preSaleData.PersonName}
      Email: ${preSaleData.MailId}
      Mobile Number: ${preSaleData.MobileNumber}
      Designation: ${preSaleData.Designation}
      Location: ${preSaleData.Location}
      Source: ${preSaleData.Source || "N/A"}
      Deal In: ${preSaleData.DealIn || "N/A"}
      Requirement Details: ${preSaleData.RequirementDetails || "N/A"}
      Last Discussion Details: ${preSaleData.LastDiscussionDetails || "N/A"}
      Last Discussion By: ${preSaleData.LastDiscussionByPS || "N/A"}
      Discussion DateTime: ${preSaleData.DiscussionDateTime || "N/A"}
      Possibility Percentage: ${preSaleData.PossibilityPercentage || "N/A"}
      Next Call Schedule: ${preSaleData.NextCallSchedule || "N/A"}
      Status: Deleted
      Deleted By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "PreSale data deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_PRESALE_FAILED", "PreSale", {
      preSaleID: req.params.id,
      error: error.message,
    });
    console.error("Delete PreSale Error:", error);
    res.status(500).json({ message: "Failed to delete PreSale data", error: error.message });
  }
});

// Assign PreSale data to Sales Executive
router.post("/assign", async (req, res) => {
  try {
    const { ids, assignedTo, createdBy } = req.body;
    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!ids || !Array.isArray(ids) || ids.length === 0 || !assignedTo) {
      return res.status(400).json({ message: "Valid IDs and assignee are required" });
    }

    const pool = await poolPromise;
    // Fetch PreSale data for email notification
    const preSaleResult = await pool
      .request()
      .query(`SELECT * FROM presale_data WHERE id IN (${ids.join(',')})`);

    const preSaleRecords = preSaleResult.recordset;

    const result = await pool
      .request()
      .input("AssignedTo", sql.NVarChar, assignedTo)
      .input("CreatedBy", sql.NVarChar, assignedTo) // Set CreatedBy to AssignedTo
      .query(`
        UPDATE presale_data 
        SET AssignedTo = @AssignedTo,
            CreatedBy = @CreatedBy
        WHERE id IN (${ids.join(',')})
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "ASSIGN_PRESALE", "PreSale", {
        preSaleIDs: ids,
        assignedTo,
        found: false,
      });
      return res.status(404).json({ message: "No PreSale records found for assignment" });
    }

    // Log the assign action
    await saveLog(req, "ASSIGN_PRESALE", "PreSale", {
      preSaleIDs: ids,
      assignedTo,
      recordCount: result.rowsAffected[0],
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com']; // CC userEmail if manager exists, always include pragya and manoj

    // Email notification
    const subject = `PreSale Data Assigned: ${result.rowsAffected[0]} Records to ${assignedTo}`;
    const description = `
      Number of Records Assigned: ${result.rowsAffected[0]}
      Assigned To: ${assignedTo}
      New Created By: ${assignedTo}
      PreSale IDs: ${ids.join(', ')}
      ${preSaleRecords.map((record, index) => `
        Record ${index + 1}:
        PreSale ID: ${record.FormattedPreSaleId}
        Company Name: ${record.CompanyName}
        Person Name: ${record.PersonName}
        Email: ${record.MailId}
        Mobile Number: ${record.MobileNumber}
        Status: ${record.Status || "N/A"}
      `).join('\n')}
      Assigned By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ 
      message: `Successfully assigned ${result.rowsAffected[0]} records`
    });
  } catch (error) {
    // Log the failed assign action
    await saveLog(req, "ASSIGN_PRESALE_FAILED", "PreSale", {
      preSaleIDs: req.body.ids,
      assignedTo: req.body.assignedTo,
      error: error.message,
    });
    console.error("Assign PreSale Error:", error);
    res.status(500).json({ message: "Failed to assign PreSale data", error: error.message });
  }
});








// Add Target
router.post("/targets/add", async (req, res) => {
  try {
    const { name, title, goal, fromDate, deadline, createdBy } = req.body;

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    // Validation
    if (!name || !title || !goal || !deadline) {
      return res.status(400).json({ message: "Please fill all required fields" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("Name", sql.NVarChar, name)
      .input("Title", sql.NVarChar, title)
      .input("Goal", sql.NVarChar, goal)
      .input("FromDate", sql.Date, fromDate)
      .input("Deadline", sql.Date, deadline)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .query(`
        INSERT INTO targets (name, title, goal, fromDate, deadline, createdBy)
        OUTPUT INSERTED.id
        VALUES (@Name, @Title, @Goal, @FromDate, @Deadline, @CreatedBy)
      `);

    const targetID = result.recordset[0].id;

    // Log the create action
    await saveLog(req, "CREATE_TARGET", "Target", {
      targetID,
      name,
      title,
      goal,
      fromDate,
      deadline,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `New Target Added: ${title} by ${createdByName}`;
    const description = `
      Target ID: ${targetID}
      Name: ${name || "N/A"}
      Title: ${title}
      Goal: ${goal}
      FromDate: ${fromDate}
      Deadline: ${deadline}
      Created By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(201).json({
      message: "Target added successfully",
      data: { targetID, createdBy: userEmail, ...req.body },
    });
  } catch (error) {
    // Log the failed create action
    await saveLog(req, "CREATE_TARGET_FAILED", "Target", {
      name: req.body.name,
      title: req.body.title,
      goal: req.body.goal,
      fromDate: req.body.fromDate,
      deadline: req.body.deadline,
      error: error.message,
    });
    console.error("Add Target Error:", error);
    res.status(500).json({ message: "Failed to add Target", error: error.message });
  }
});

// Get all Targets
router.get("/targets/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT id, name, title, goal, fromDate, deadline, createdBy FROM targets");
    const data = result.recordset || [];

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_TARGETS", "Target", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_TARGETS_FAILED", "Target", {
      error: error.message,
    });
    console.error("Get All Targets Error:", error);
    res.status(500).json({ message: "Failed to fetch Targets", error: error.message });
  }
});

// Update Target
router.post("/targets/update", async (req, res) => {
  try {
    const { id, name, title, goal, fromDate, deadline, createdBy } = req.body;

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!id) {
      return res.status(400).json({ message: "Target ID is required for update" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("Name", sql.NVarChar, name)
      .input("Title", sql.NVarChar, title)
      .input("Goal", sql.NVarChar, goal)
      .input("FromDate", sql.Date, fromDate)
      .input("Deadline", sql.Date, deadline)
      .query(`
        UPDATE targets 
        SET name = @Name, title = @Title, goal = @Goal, fromDate = @FromDate, deadline = @Deadline
        WHERE id = @id
      `); // Fixed SQL syntax: Added 'fromDate = @FromDate'

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_TARGET", "Target", {
        targetID: id,
        found: false,
      });
      return res.status(404).json({ message: "Target record not found" });
    }

    // Log the update action
    await saveLog(req, "UPDATE_TARGET", "Target", {
      targetID: id,
      name,
      title,
      goal,
      fromDate,
      deadline,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `Target Updated: ${title} by ${createdByName}`;
    const description = `
      Target ID: ${id}
      Name: ${name || "N/A"}
      Title: ${title}
      Goal: ${goal}
      FromDate: ${fromDate}
      Deadline: ${deadline}
      Updated By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Target updated successfully" });
  } catch (error) {
    // Log the failed update action
    await saveLog(req, "UPDATE_TARGET_FAILED", "Target", {
      targetID: req.body.id,
      name: req.body.name,
      title: req.body.title,
      goal: req.body.goal,
      fromDate: req.body.fromDate,
      deadline: req.body.deadline,
      error: error.message,
    });
    console.error("Update Target Error:", error);
    res.status(500).json({ message: "Failed to update Target", error: error.message });
  }
});

// Delete Target
router.post("/targets/delete/:id", async (req, res) => {
  try {
    const userEmail = req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;
    // Fetch Target data before deletion for email notification
    const targetResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT id, name, title, goal, fromDate, deadline, createdBy FROM targets WHERE id = @id");

    if (targetResult.recordset.length === 0) {
      await saveLog(req, "DELETE_TARGET", "Target", {
        targetID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Target record not found" });
    }

    const targetData = targetResult.recordset[0];

    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM targets WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_TARGET", "Target", {
        targetID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Target record not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_TARGET", "Target", {
      targetID: req.params.id,
      name: targetData.name,
      title: targetData.title,
      goal: targetData.goal,
      fromDate: targetData.fromDate,
      deadline: targetData.deadline,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `Target Deleted: ${targetData.title} by ${createdByName}`;
    const description = `
      Target ID: ${targetData.id}
      Name: ${targetData.name || "N/A"}
      Title: ${targetData.title}
      Goal: ${targetData.goal}
      FromDate: ${targetData.fromDate || "N/A"} // Fixed: Corrected fromDate reference
      Deadline: ${targetData.deadline}
      Status: Deleted
      Deleted By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Target deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_TARGET_FAILED", "Target", {
      targetID: req.params.id,
      error: error.message,
    });
    console.error("Delete Target Error:", error);
    res.status(500).json({ message: "Failed to delete Target", error: error.message });
  }
});

module.exports = router;














// --- Incentive Routes ---
// Add Incentive
router.post("/incentives/add", async (req, res) => {
  try {
    const { name, title, dateFrom, dateTo, percentage, createdBy } = req.body;

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    // Validation
    if (!name || !title || !dateFrom || !dateTo || !percentage) {
      return res.status(400).json({ message: "Please fill all required fields" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("Name", sql.NVarChar, name)
      .input("Title", sql.NVarChar, title)
      .input("DateFrom", sql.Date, dateFrom)
      .input("DateTo", sql.Date, dateTo)
      .input("Percentage", sql.Decimal(5, 2), percentage)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .query(`
        INSERT INTO incentives (name, title, dateFrom, dateTo, percentage, createdBy)
        OUTPUT INSERTED.id
        VALUES (@Name, @Title, @DateFrom, @DateTo, @Percentage, @CreatedBy)
      `);

    const incentiveID = result.recordset[0].id;

    // Log the create action
    await saveLog(req, "CREATE_INCENTIVE", "Incentive", {
      incentiveID,
      name,
      title,
      dateFrom,
      dateTo,
      percentage,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `New Incentive Added: ${name} by ${createdByName}`;
    const description = `
      Incentive ID: ${incentiveID}
      Name: ${name}
      Title: ${title}
      Date From: ${dateFrom}
      Date To: ${dateTo}
      Percentage: ${percentage}
      Created By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(201).json({
      message: "Incentive added successfully",
      data: { incentiveID, createdBy: userEmail, ...req.body },
    });
  } catch (error) {
    // Log the failed create action
    await saveLog(req, "CREATE_INCENTIVE_FAILED", "Incentive", {
      name: req.body.name,
      title: req.body.title,
      dateFrom: req.body.dateFrom,
      dateTo: req.body.dateTo,
      percentage: req.body.percentage,
      error: error.message,
    });
    console.error("Add Incentive Error:", error);
    res.status(500).json({ message: "Failed to add Incentive", error: error.message });
  }
});

// Get all Incentives
router.get("/incentives/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM incentives");
    const data = result.recordset || [];

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_INCENTIVES", "Incentive", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_INCENTIVES_FAILED", "Incentive", {
      error: error.message,
    });
    console.error("Get All Incentives Error:", error);
    res.status(500).json({ message: "Failed to fetch Incentives", error: error.message });
  }
});

// Update Incentive
router.post("/incentives/update", async (req, res) => {
  try {
    const { id, name, title, dateFrom, dateTo, percentage, createdBy } = req.body;

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!id) {
      return res.status(400).json({ message: "Incentive ID is required for update" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("Name", sql.NVarChar, name)
      .input("Title", sql.NVarChar, title)
      .input("DateFrom", sql.Date, dateFrom)
      .input("DateTo", sql.Date, dateTo)
      .input("Percentage", sql.Decimal(5, 2), percentage)
      .query(`
        UPDATE incentives 
        SET name = @Name, title = @Title, dateFrom = @DateFrom, dateTo = @DateTo, percentage = @Percentage
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_INCENTIVE", "Incentive", {
        incentiveID: id,
        found: false,
      });
      return res.status(404).json({ message: "Incentive record not found" });
    }

    // Log the update action
    await saveLog(req, "UPDATE_INCENTIVE", "Incentive", {
      incentiveID: id,
      name,
      title,
      dateFrom,
      dateTo,
      percentage,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `Incentive Updated: ${name} by ${createdByName}`;
    const description = `
      Incentive ID: ${id}
      Name: ${name}
      Title: ${title}
      Date From: ${dateFrom}
      Date To: ${dateTo}
      Percentage: ${percentage}
      Updated By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Incentive updated successfully" });
  } catch (error) {
    // Log the failed update action
    await saveLog(req, "UPDATE_INCENTIVE_FAILED", "Incentive", {
      incentiveID: req.body.id,
      name: req.body.name,
      title: req.body.title,
      dateFrom: req.body.dateFrom,
      dateTo: req.body.dateTo,
      percentage: req.body.percentage,
      error: error.message,
    });
    console.error("Update Incentive Error:", error);
    res.status(500).json({ message: "Failed to update Incentive", error: error.message });
  }
});

// Delete Incentive
router.post("/incentives/delete/:id", async (req, res) => {
  try {
    const userEmail = req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;
    // Fetch Incentive data before deletion for email notification
    const incentiveResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT * FROM incentives WHERE id = @id");

    if (incentiveResult.recordset.length === 0) {
      await saveLog(req, "DELETE_INCENTIVE", "Incentive", {
        incentiveID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Incentive record not found" });
    }

    const incentiveData = incentiveResult.recordset[0];

    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM incentives WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_INCENTIVE", "Incentive", {
        incentiveID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Incentive record not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_INCENTIVE", "Incentive", {
      incentiveID: req.params.id,
      name: incentiveData.name,
      title: incentiveData.title,
      dateFrom: incentiveData.dateFrom,
      dateTo: incentiveData.dateTo,
      percentage: incentiveData.percentage,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `Incentive Deleted: ${incentiveData.name} by ${createdByName}`;
    const description = `
      Incentive ID: ${incentiveData.id}
      Name: ${incentiveData.name}
      Title: ${incentiveData.title}
      Date From: ${incentiveData.dateFrom}
      Date To: ${incentiveData.dateTo}
      Percentage: ${incentiveData.percentage}
      Status: Deleted
      Deleted By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Incentive deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_INCENTIVE_FAILED", "Incentive", {
      incentiveID: req.params.id,
      error: error.message,
    });
    console.error("Delete Incentive Error:", error);
    res.status(500).json({ message: "Failed to delete Incentive", error: error.message });
  }
});


// Add Closed Deal Incentive Billing
router.post("/closed-deal-incentive-billing/add", async (req, res) => {
  try {
    const { CustomerName, CustomerInvoiceNo, BillingAmt, InvoiceDate, BaseAmt, createdBy } = req.body;

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    // Validation
    if (!CustomerName || !CustomerInvoiceNo || !BillingAmt || !InvoiceDate || !BaseAmt) {
      return res.status(400).json({ message: "Please fill all required fields" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("CustomerName", sql.NVarChar, CustomerName)
      .input("CustomerInvoiceNo", sql.NVarChar, CustomerInvoiceNo)
      .input("BillingAmt", sql.Decimal(18, 2), BillingAmt)
      .input("InvoiceDate", sql.Date, InvoiceDate)
      .input("BaseAmt", sql.Decimal(18, 2), BaseAmt)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .query(`
        INSERT INTO sales_ClosedealIncentiveBilling (CustomerName, CustomerInvoiceNo, BillingAmt, InvoiceDate, BaseAmt, createdBy)
        OUTPUT INSERTED.id
        VALUES (@CustomerName, @CustomerInvoiceNo, @BillingAmt, @InvoiceDate, @BaseAmt, @CreatedBy)
      `);

    const billingID = result.recordset[0].id;

    // Log the create action
    await saveLog(req, "CREATE_CLOSED_DEAL_INCENTIVE_BILLING", "ClosedDealIncentiveBilling", {
      billingID,
      CustomerName,
      CustomerInvoiceNo,
      BillingAmt,
      InvoiceDate,
      BaseAmt,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `New Closed Deal Incentive Billing Added: ${CustomerName} by ${createdByName}`;
    const description = `
      Billing ID: ${billingID}
      Customer Name: ${CustomerName}
      Customer Invoice No: ${CustomerInvoiceNo}
      Billing Amount: ${BillingAmt}
      Invoice Date: ${InvoiceDate}
      Base Amount: ${BaseAmt}
      Created By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(201).json({
      message: "Closed Deal Incentive Billing added successfully",
      data: { billingID, createdBy: userEmail, ...req.body },
    });
  } catch (error) {
    // Log the failed create action
    await saveLog(req, "CREATE_CLOSED_DEAL_INCENTIVE_BILLING_FAILED", "ClosedDealIncentiveBilling", {
      CustomerName: req.body.CustomerName,
      CustomerInvoiceNo: req.body.CustomerInvoiceNo,
      BillingAmt: req.body.BillingAmt,
      InvoiceDate: req.body.InvoiceDate,
      BaseAmt: req.body.BaseAmt,
      error: error.message,
    });
    console.error("Add Closed Deal Incentive Billing Error:", error);
    res.status(500).json({ message: "Failed to add Closed Deal Incentive Billing", error: error.message });
  }
});

// Get all Closed Deal Incentive Billings
router.get("/closed-deal-incentive-billing/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM sales_ClosedealIncentiveBilling");
    const data = result.recordset || [];

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_CLOSED_DEAL_INCENTIVE_BILLINGS", "ClosedDealIncentiveBilling", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_CLOSED_DEAL_INCENTIVE_BILLINGS_FAILED", "ClosedDealIncentiveBilling", {
      error: error.message,
    });
    console.error("Get All Closed Deal Incentive Billings Error:", error);
    res.status(500).json({ message: "Failed to fetch Closed Deal Incentive Billings", error: error.message });
  }
});

// Update Closed Deal Incentive Billing
router.post("/closed-deal-incentive-billing/update", async (req, res) => {
  try {
    const { id, CustomerName, CustomerInvoiceNo, BillingAmt, InvoiceDate, BaseAmt, createdBy } = req.body;

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!id) {
      return res.status(400).json({ message: "Billing ID is required for update" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("CustomerName", sql.NVarChar, CustomerName)
      .input("CustomerInvoiceNo", sql.NVarChar, CustomerInvoiceNo)
      .input("BillingAmt", sql.Decimal(18, 2), BillingAmt)
      .input("InvoiceDate", sql.Date, InvoiceDate)
      .input("BaseAmt", sql.Decimal(18, 2), BaseAmt)
      .query(`
        UPDATE sales_ClosedealIncentiveBilling 
        SET CustomerName = @CustomerName, CustomerInvoiceNo = @CustomerInvoiceNo, BillingAmt = @BillingAmt, InvoiceDate = @InvoiceDate, BaseAmt = @BaseAmt
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_CLOSED_DEAL_INCENTIVE_BILLING", "ClosedDealIncentiveBilling", {
        billingID: id,
        found: false,
      });
      return res.status(404).json({ message: "Closed Deal Incentive Billing record not found" });
    }

    // Log the update action
    await saveLog(req, "UPDATE_CLOSED_DEAL_INCENTIVE_BILLING", "ClosedDealIncentiveBilling", {
      billingID: id,
      CustomerName,
      CustomerInvoiceNo,
      BillingAmt,
      InvoiceDate,
      BaseAmt,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `Closed Deal Incentive Billing Updated: ${CustomerName} by ${createdByName}`;
    const description = `
      Billing ID: ${id}
      Customer Name: ${CustomerName}
      Customer Invoice No: ${CustomerInvoiceNo}
      Billing Amount: ${BillingAmt}
      Invoice Date: ${InvoiceDate}
      Base Amount: ${BaseAmt}
      Updated By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Closed Deal Incentive Billing updated successfully" });
  } catch (error) {
    // Log the failed update action
    await saveLog(req, "UPDATE_CLOSED_DEAL_INCENTIVE_BILLING_FAILED", "ClosedDealIncentiveBilling", {
      billingID: req.body.id,
      CustomerName: req.body.CustomerName,
      CustomerInvoiceNo: req.body.CustomerInvoiceNo,
      BillingAmt: req.body.BillingAmt,
      InvoiceDate: req.body.InvoiceDate,
      BaseAmt: req.body.BaseAmt,
      error: error.message,
    });
    console.error("Update Closed Deal Incentive Billing Error:", error);
    res.status(500).json({ message: "Failed to update Closed Deal Incentive Billing", error: error.message });
  }
});

// Delete Closed Deal Incentive Billing
router.post("/closed-deal-incentive-billing/delete/:id", async (req, res) => {
  try {
    const userEmail = req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;
    // Fetch Billing data before deletion for email notification
    const billingResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT * FROM sales_ClosedealIncentiveBilling WHERE id = @id");

    if (billingResult.recordset.length === 0) {
      await saveLog(req, "DELETE_CLOSED_DEAL_INCENTIVE_BILLING", "ClosedDealIncentiveBilling", {
        billingID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Closed Deal Incentive Billing record not found" });
    }

    const billingData = billingResult.recordset[0];

    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM sales_ClosedealIncentiveBilling WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_CLOSED_DEAL_INCENTIVE_BILLING", "ClosedDealIncentiveBilling", {
        billingID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Closed Deal Incentive Billing record not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_CLOSED_DEAL_INCENTIVE_BILLING", "ClosedDealIncentiveBilling", {
      billingID: req.params.id,
      CustomerName: billingData.CustomerName,
      CustomerInvoiceNo: billingData.CustomerInvoiceNo,
      BillingAmt: billingData.BillingAmt,
      InvoiceDate: billingData.InvoiceDate,
      BaseAmt: billingData.BaseAmt,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `Closed Deal Incentive Billing Deleted: ${billingData.CustomerName} by ${createdByName}`;
    const description = `
      Billing ID: ${billingData.id}
      Customer Name: ${billingData.CustomerName}
      Customer Invoice No: ${billingData.CustomerInvoiceNo}
      Billing Amount: ${billingData.BillingAmt}
      Invoice Date: ${billingData.InvoiceDate}
      Base Amount: ${billingData.BaseAmt}
      Status: Deleted
      Deleted By: ${createdByName || "N/A"}
    `;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Closed Deal Incentive Billing deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_CLOSED_DEAL_INCENTIVE_BILLING_FAILED", "ClosedDealIncentiveBilling", {
      billingID: req.params.id,
      error: error.message,
    });
    console.error("Delete Closed Deal Incentive Billing Error:", error);
    res.status(500).json({ message: "Failed to delete Closed Deal Incentive Billing", error: error.message });
  }
});








module.exports = router;