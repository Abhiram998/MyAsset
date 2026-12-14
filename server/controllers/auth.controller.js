const authService = require('../services/auth.service');
const userRepository = require('../repositories/user.repository');
const { validateNewPassword } = require('../utils/password');
const { issueCsrfToken, rotateCsrfToken, clearCsrfCookie } = require('../middleware/csrf');
const { isPublicRegistrationDisabled } = require('../config/envIsolation');

class AuthController {
    async login(req, res) {
        try {
            const { email, password } = req.body || {};

            if (!email || !password) {
                return res.status(400).json({ error: 'Email and password are required' });
            }

            const { token, user } = await authService.login(email, password);

            res.cookie('token', token, {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'strict',
                maxAge: 8 * 60 * 60 * 1000 // 8 hours
            });
            const csrfToken = rotateCsrfToken(res);

            res.json({ message: 'Login successful', user, csrfToken });
        } catch (error) {
            if (error.status === 403) {
                return res.status(403).json({ error: error.message });
            }
            console.error('Login error:', error.message);
            res.status(401).json({ error: 'Invalid email or password' });
        }
    }

    getConfig(req, res) {
        res.json({ registrationEnabled: !isPublicRegistrationDisabled() });
    }

    async register(req, res) {
        try {
            if (isPublicRegistrationDisabled()) {
                return res.status(403).json({ error: 'Self-service registration is disabled on this demo environment.' });
            }
            const { companyName, firstName, lastName, email, password } = req.body || {};

            if (!companyName || typeof companyName !== 'string' || !companyName.trim()) {
                return res.status(400).json({ error: 'Company name is required' });
            }
            if (!firstName || typeof firstName !== 'string' || !firstName.trim() || !lastName || typeof lastName !== 'string' || !lastName.trim()) {
                return res.status(400).json({ error: 'First name and last name are required' });
            }
            if (!email || typeof email !== 'string' || !email.trim()) {
                return res.status(400).json({ error: 'Work email is required' });
            }
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(email.trim())) {
                return res.status(400).json({ error: 'Please provide a valid work email address' });
            }
            const pwCheck = validateNewPassword(password);
            if (!pwCheck.valid) {
                return res.status(400).json({ error: pwCheck.error });
            }

            const { token, user } = await authService.register({
                companyName: companyName.trim(),
                firstName: firstName.trim(),
                lastName: lastName.trim(),
                email: email.trim().toLowerCase(),
                password
            });

            res.cookie('token', token, {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'strict',
                maxAge: 8 * 60 * 60 * 1000 // 8 hours
            });
            const csrfToken = rotateCsrfToken(res);

            res.status(201).json({ message: 'Company registered successfully', user, csrfToken });
        } catch (error) {
            console.error('Registration error:', error.message);
            if (error.message.includes('already exists') || error.code === '23505' || error.message.includes('UNIQUE constraint failed')) {
                return res.status(409).json({ error: 'An account with this email already exists' });
            }
            res.status(400).json({ error: 'Registration failed' });
        }
    }

    logout(req, res) {
        res.clearCookie('token', {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict'
        });
        clearCsrfCookie(res);
        res.json({ message: 'Logged out successfully' });
    }

    getCsrf(req, res) {
        const csrfToken = issueCsrfToken(req, res);
        res.json({ csrfToken });
    }

    async getSession(req, res) {
        if (!req.user) {
            return res.status(401).json({ error: 'Not authenticated' });
        }
        const freshUser = await userRepository.findById(req.user.id);
        if (!freshUser) {
            return res.status(401).json({ error: 'User no longer exists' });
        }
        const csrfToken = issueCsrfToken(req, res);
        let roleLabels = {};
        try {
            const configService = require('../services/config.service');
            const cfg = await configService.getOrganizationConfig(freshUser.organization_id);
            roleLabels = cfg.role_labels || {};
        } catch (_) {}
        res.json({
            user: {
                id: freshUser.id,
                email: freshUser.email,
                role: freshUser.role_name,
                role_name: freshUser.role_name,
                role_display_name: roleLabels[freshUser.role_name] || freshUser.role_name,
                role_labels: roleLabels,
                organization_id: freshUser.organization_id,
                employee_id: freshUser.employee_id,
                first_name: freshUser.first_name || '',
                last_name: freshUser.last_name || '',
                is_active: freshUser.is_active === true || freshUser.is_active === 1
            },
            csrfToken
        });
    }
}

module.exports = new AuthController();
