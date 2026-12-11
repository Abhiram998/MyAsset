const teamService = require('../services/team.service');

class TeamController {
    async list(req, res) {
        try {
            const teams = await teamService.listTeams(req.user);
            res.json(teams);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load teams' });
        }
    }

    async create(req, res) {
        try {
            const team = await teamService.createTeam(req.user, req.body || {});
            res.status(201).json(team);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to create team' });
        }
    }

    async update(req, res) {
        try {
            const team = await teamService.updateTeam(req.user, req.params.id, req.body || {});
            res.json(team);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to update team' });
        }
    }

    async addMember(req, res) {
        try {
            const result = await teamService.addMember(req.user, req.params.id, req.body || {});
            res.status(201).json(result);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to add team member' });
        }
    }

    async removeMember(req, res) {
        try {
            await teamService.removeMember(req.user, req.params.id, req.params.employeeId);
            res.json({ message: 'Team member removed' });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to remove team member' });
        }
    }
}

module.exports = new TeamController();
