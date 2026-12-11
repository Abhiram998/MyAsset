const employeeRepository = require('../repositories/employee.repository');

class EmployeeController {
    async getAllEmployees(req, res) {
        try {
            const filters = {
                search: req.query.search,
                status: req.query.status,
                employment_status: req.query.employment_status,
                availability_status: req.query.availability_status,
                role: req.query.role
            };
            const employees = await employeeRepository.findAll(req.user, filters);
            res.json(employees);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async getEmployeeById(req, res) {
        try {
            const employee = await employeeRepository.findById(req.params.id, req.user);
            if (!employee) {
                return res.status(404).json({ error: 'Employee not found or access denied' });
            }
            res.json(employee);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async createEmployee(req, res) {
        try {
            const { first_name, last_name } = req.body;
            if (!first_name || !last_name) {
                return res.status(400).json({ error: 'First name and last name are required' });
            }

            const id = await employeeRepository.create(req.body, req.user);

            const activityService = require('../services/activity.service');
            await activityService.logActivity(req.user, 'CREATED_EMPLOYEE', null, null, null, `Created employee ${first_name} ${last_name}`);

            res.status(201).json({ id, message: 'Employee created successfully' });
        } catch (error) {
            if (error.message.includes('already exists')) {
                return res.status(409).json({ error: error.message });
            }
            res.status(500).json({ error: error.message });
        }
    }

    async updateEmployee(req, res) {
        try {
            const id = req.params.id;
            const updated = await employeeRepository.update(id, req.body, req.user);
            if (!updated) {
                return res.status(404).json({ error: 'Employee not found' });
            }

            const activityService = require('../services/activity.service');
            await activityService.logActivity(req.user, 'UPDATED_EMPLOYEE', null, null, null, `Updated employee ID ${id}`);

            res.json({ message: 'Employee updated successfully' });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }
}

module.exports = new EmployeeController();
