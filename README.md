# CableNet Manager

**A Full-Stack Cable TV & Broadband Management System**

CableNet Manager is a web-based management platform developed to simplify the daily operations of cable television and broadband internet service providers.

The application provides a centralized platform for managing customers, service connections, monthly billing, payment collections, outstanding balances and staff activities.

It features separate Owner and Worker interfaces, allowing business owners to monitor operations and approve collections while workers can manage daily customer payments.

## 🚀 Live Demo

[Open CableNet Manager](https://cablenet-manager.ai.studio/)

## 🎯 Project Objectives

- Digitize cable TV and broadband customer management.
- Maintain separate Cable TV and Internet customer records.
- Simplify monthly billing and outstanding balance tracking.
- Record daily Cash and UPI collections.
- Provide Owner approval for Worker payment submissions.
- Improve transparency in payment and collection management.
- Maintain centralized and persistent application data.

## 🛠️ Technology Stack

**Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4

**Backend:** Node.js, Express 4, Zod

**Database:** PostgreSQL

**ORM:** Prisma

**Security:** Cookie-based authentication and CSRF protection

**Deployment:** Render and Neon PostgreSQL

## 👥 User Roles

### Owner
- Manage customers and service connections.
- Monitor billing and collections.
- Review and approve Worker submissions.
- Track outstanding customer balances.
- Access business reports.

### Worker
- View customer information.
- Record daily customer payments.
- Select Cash or UPI payment methods.
- Submit daily collections for Owner approval.
- View payment and pending customer information.

## 📌 Core Modules

1. Dashboard and Analytics
2. Cable TV Customer Management
3. Internet Customer Management
4. All Customer Management
5. Monthly Billing
6. Payment Collection
7. Owner Approval System
8. Pending Customer Management
9. Reports and Statements
10. Payment Corrections and Audit History

## 🔄 System Workflows

### Overall System Workflow

![CableNet System Workflow](images/cablenet-system-workflow.png)

### Billing and Collection Workflow

![Billing and Collection Workflow](images/billing-collection-workflow.png)

## 🗄️ Database

The application uses PostgreSQL to store customer records, service information, billing details, payment transactions and collection approvals. Prisma ORM is used for database operations.

## 🔐 Security

- Role-based access for Owner and Worker.
- Cookie-based authentication.
- CSRF protection.
- Server-side request validation.

## 🌱 Project Purpose

This project aims to modernize the daily operations of small cable TV and broadband service providers by replacing manual record management with a centralized digital platform.

---

**Project:** CableNet Manager  
**Category:** Full-Stack Web Development  
**Domain:** Cable TV and Broadband Management  
**Live Application:** https://cablenet-manager.ai.studio/
