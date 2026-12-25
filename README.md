# RiskLife — Blood Donation Platform

RiskLife is a blood donation coordination platform for Bangladesh. It helps people find suitable blood donors, create and manage donation requests, and access reliable blood donation guidance.

## Live Application

- **Frontend:** https://risk-life.vercel.app
- **Backend API:** https://risk-life-server.vercel.app
- **GitHub Repository:** https://github.com/mehadeehassan/RiskLife
- **Client source:** [client](https://github.com/mehadeehassan/RiskLife/tree/main/client)
- **Server source:** [server](https://github.com/mehadeehassan/RiskLife/tree/main/server)

## Key Features

- Donor registration and login with role-based access for Donors, Volunteers, and Admins.
- User profile management, including blood group, district, upazila, and avatar.
- Public donor search by blood group, district, and upazila.
- Donation request creation, listing, filtering, updating, and status management.
- Role-based dashboards for donors, volunteers, and administrators.
- Admin user management, including role changes and account blocking/unblocking.
- Admin management of the homepage featured-section content.
- Dashboard statistics for donors, donation requests, and verified funding.
- Daily, weekly, and monthly donation-request analytics.
- Funding workflow with SSLCommerz payment integration.
- AI-powered blood donation information chatbot.
- Print or save filtered donor search results as PDF.
- Responsive interface with homepage animations.

## Technology Stack

- **Frontend:** Next.js App Router, React, TypeScript, Tailwind CSS.
- **Backend:** Node.js, Express.js, TypeScript.
- **Database:** MongoDB.
- **Authentication & Security:** Better Auth, JWT, role-based authorization.
- **Payment:** SSLCommerz.
- **AI:** Google Gemini.

## npm Packages Used

**Client**
- `next`, `react`, `react-dom`
- `better-auth`
- `tailwindcss`, `@tailwindcss/postcss`
- `class-variance-authority`, `cn`, `shadcn`
- `lucide-react`
- `recharts`
- `framer-motion`

**Server**
- `express`, `cors`, `dotenv`
- `mongodb`
- `better-auth`, `jose`
- `express-rate-limit`
- `sharp`
- `@google/genai`

**Development**
- `typescript`, `tsx`, `concurrently`, `eslint`, `playwright`

## Run Locally

**Requirements:** Node.js 24 or later and npm 11 or later.

1. Clone the repository:
   ```bash
   git clone https://github.com/mehadeehassan/RiskLife.git
   cd RiskLife
   ```
2. Install dependencies:
   ```bash
   npm ci
   ```
3. Configure the backend environment using `server/.env.example`. Add the required MongoDB connection string and authentication secret. Add optional service keys when enabling avatar uploads, Gemini chat, or payment features.
4. Start the client and server:
   ```bash
   npm run dev
   ```
5. Open **http://localhost:3000**.

## Project Structure

- `client/` — Next.js frontend application.
- `server/` — Express API and MongoDB integration.
