const transporter = require("./emailConfig");
const sql = require("mssql");
const poolPromise = require("../models/RaiseRequest"); // Assuming same DB connection as in the main file

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return 'N/A';
  return email.split('@')[0]; // Extracts name before '@' symbol (e.g., 'kishan' from 'kishan@pragyavani.com')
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

    // Fetch the email of the reporting manager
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

// Function to generate HTML email template
const generateEmailTemplate = (subject, description) => {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${subject}</title>
      <style>
        body {
          font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
          margin: 0;
          padding: 0;
          background-color: #f4f4f4;
        }
        .container {
          max-width: 600px;
          margin: 20px auto;
          background: #ffffff;
          padding: 20px;
          border-radius: 8px;
          box-shadow: 0 4px 8px rgba(0, 0, 0, 0.1);
          border: 1px solid #e0e0e0; /* Thinner border */
        }
        .header {
          background: linear-gradient(135deg, #6e8efb, #a777e3);
          color: #ffffff;
          padding: 20px;
          text-align: center;
          border-radius: 8px 8px 0 0;
        }
        .header h1 {
          margin: 0;
          font-size: 24px;
        }
        .content {
          padding: 20px;
          background-color: #f9f9f9;
        }
        .content p {
          margin: 10px 0;
          font-size: 16px;
          color: #333333;
          line-height: 1.6;
        }
        .footer {
          background-color: #f0f0f0;
          padding: 15px;
          text-align: center;
          border-radius: 0 0 8px 8px;
          font-size: 14px;
          color: #555;
        }
        .footer a {
          color: #6e8efb;
          text-decoration: none;
          font-weight: bold;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <h1>${subject}</h1>
        </div>
        <div class="content">
          ${description.split('\n').map(line => `<p>${line}</p>`).join('')}
        </div>
        <div class="footer">
          <p>Thank you for being a part of Pragyavani Solutions LLP.</p>
          <p>Contact us at: 9628679229</p>
          <p><a href="mailto:ops.pragyavani@gmail.com">Contact Us</a></p>
        </div>
      </div>
    </body>
    </html>
  `;
};


// Function to send email notification
const sendEmailNotification = async (to, cc, subject, description, additionalCC = []) => {
  const mailOptions = {
    from: process.env.EMAIL_USER || "ops.pragyavani@gmail.com",
    to: to,
    cc: [...(Array.isArray(cc) ? cc : [cc]), ...additionalCC].filter(Boolean).join(", "),
    subject: subject,
    html: generateEmailTemplate(subject, description),
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log("✅ Email notification sent successfully to:", to, "CC:", cc, additionalCC);
  } catch (error) {
    console.error("❌ Error sending email notification:", error);
  }
};

// Function to get employee details (retained for compatibility)
const getEmployeeDetails = async (email) => {
  try {
    const pool = await poolPromise;
    const reportingManagerEmail = await getReportingManagerEmail(email, pool);
    return {
      email: email,
      reportingManagerEmail: reportingManagerEmail,
    };
  } catch (error) {
    console.error("Error fetching employee details:", error);
    return { email: email, reportingManagerEmail: null };
  }
};

module.exports = { getEmployeeDetails, sendEmailNotification, getCreatedByName, getReportingManagerEmail };