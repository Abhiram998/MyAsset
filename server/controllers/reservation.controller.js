const reservationService = require('../services/reservation.service');

class ReservationController {
    async list(req, res) {
        try {
            const rows = await reservationService.listReservations(req.user, {
                asset_id: req.query.asset_id,
                status: req.query.status
            });
            res.json(rows);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load reservations' });
        }
    }

    async create(req, res) {
        try {
            const created = await reservationService.createReservation(req.user, req.body || {});
            res.status(201).json(created);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to create reservation' });
        }
    }

    async cancel(req, res) {
        try {
            await reservationService.cancelReservation(req.user, req.params.id, req.body?.reason || 'Cancelled');
            res.json({ message: 'Reservation cancelled successfully' });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to cancel reservation' });
        }
    }
}

module.exports = new ReservationController();
