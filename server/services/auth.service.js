const jwt = require('jsonwebtoken');
const userRepository = require('../repositories/user.repository');
const { getJwtSecret, JWT_EXPIRES_IN } = require('../config/auth.config');
const { hashPassword, verifyPassword } = require('../utils/password');

class AuthService {
    async login(email, password) {
        const cleanEmail = String(email || '').trim().toLowerCase();
        const user = await userRepository.findByEmail(cleanEmail);

        if (!user) {
            throw new Error('Invalid email or password');
        }

        const isValid = await verifyPassword(password, user.password_hash);
        if (!isValid) {
            throw new Error('Invalid email or password');
        }

        const isActive = user.is_active === true || user.is_active === 1;
        if (!isActive) {
            const err = new Error('Account is deactivated. Contact your organization administrator.');
            err.status = 403;
            throw err;
        }

        const tokenVersion = Number(user.token_version || 1);
        const tokenPayload = {
            id: user.id,
            organization_id: user.organization_id,
            token_version: tokenVersion
        };

        const token = jwt.sign(tokenPayload, getJwtSecret(), { expiresIn: JWT_EXPIRES_IN });

        return {
            token,
            user: {
                id: user.id,
                email: user.email,
                role: user.role_name,
                role_name: user.role_name,
                organization_id: user.organization_id,
                employee_id: user.employee_id,
                first_name: user.first_name || '',
                last_name: user.last_name || '',
                is_active: true
            }
        };
    }

    async register({ companyName, firstName, lastName, email, password }) {
        const cleanEmail = String(email || '').trim().toLowerCase();
        const existing = await userRepository.findByEmail(cleanEmail);
        if (existing) {
            throw new Error('An account with this email already exists');
        }

        const password_hash = await hashPassword(password);
        const { organizationId, userId, employeeId } = await userRepository.createOrganizationWithAdmin({
            companyName,
            firstName,
            lastName,
            email: cleanEmail,
            password_hash
        });

        const tokenPayload = {
            id: userId,
            organization_id: organizationId,
            token_version: 1
        };

        const token = jwt.sign(tokenPayload, getJwtSecret(), { expiresIn: JWT_EXPIRES_IN });

        return {
            token,
            user: {
                id: userId,
                email: cleanEmail,
                role: 'ADMIN',
                role_name: 'ADMIN',
                organization_id: organizationId,
                employee_id: employeeId,
                first_name: firstName,
                last_name: lastName,
                company_name: companyName,
                is_active: true
            }
        };
    }
}

module.exports = new AuthService();
