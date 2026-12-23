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

![CableNet System Workflow](<img width="1917" height="978" alt="Screenshot 2026-12-23 102747" src="https://github.com/user-attachments/assets/d4e314a6-e21b-41b8-a737-ed72da0aed11" />
)

### Billing and Collection Workflow

![Billing and Collection Workflow](<img width="1917" height="975" alt="image" src="https://github.com/user-attachments/assets/1d4f8163-b7f4-4257-96cb-8948fd24a07e" />
)
### How the Workflows Work Together

- Customer Management stores and maintains customer information.
- Billing calculates monthly service charges.
- Workers record customer payments.
- Owners review and approve collection submissions.
- PostgreSQL stores the application data.
  <img width="882" height="698" alt="Screenshot 2026-12-23 102630" src="https://github.com/user-attachments/assets/8f87e4ef-7b36-49b0-be83-b4f8db15afe7" />


## 🏗️ 1. Application Architecture

```mermaid
flowchart TD
    A[Owner / Worker] --> B[React Web Interface]
    B --> C[Backend API - Node.js / Express]
    C --> D[Authentication & Authorization]
    D --> E[Input Validation - Zod]
    E --> F[Business Logic]
    F <--> G[Prisma ORM]
    G <--> H[(PostgreSQL Database)]
    F --> I[API Response]
    I --> B
    B --> J[Dashboard & Reports]
```

## 🔄 2. Overall System Workflow

```mermaid
flowchart TD
    A[Start] --> B[User Login]
    B --> C{User Role}

    C -->|Owner| D[Owner Dashboard]
    C -->|Worker| E[Worker Dashboard]

    D --> F[Manage Customers]
    E --> G[View Customer Details]

    F --> H[Cable TV / Internet]
    G --> I[Record Customer Payment]

    H --> J[Monthly Billing]
    J --> K[Calculate Outstanding Balance]
    K --> L[Generate Customer Bills]

    I --> M[Submit Daily Collection]
    M --> N[Owner Approval]
    N --> O{Approval Status}

    O -->|Approved| P[Update Payment Records]
    O -->|Rejected| Q[Return for Correction]

    P --> R[Update Customer Balance]
    R --> S[Update Dashboard & Reports]
    Q --> E
```

## 👥 3. Customer Management Workflow

```mermaid
flowchart TD
    A[Owner Login] --> B[Customer Management]
    B --> C{Select Service}

    C -->|Cable TV| D[Cable Customer]
    C -->|Internet| E[Internet Customer]

    D --> F[Enter Customer Details]
    E --> F

    F --> G[Validate Information]
    G --> H{Valid Data?}

    H -->|No| I[Show Validation Error]
    I --> F

    H -->|Yes| J[Save Customer]
    J --> K[(PostgreSQL Database)]
    K --> L[Display Customer List]

    L --> M[Edit / Activate / Deactivate]
    M --> K
```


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
