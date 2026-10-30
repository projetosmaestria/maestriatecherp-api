const Op = require('sequelize').Op;
const MotivoPerda = require('../../models/ppcp/motivo_perda');
const helper = require('../../utils/helper.util');
const dbProducao = require('../../databases/sq_producao');

// Garante existência da tabela motivo_perda no banco sq_producao
async function garantirTabela() {
    try {
        await dbProducao.query(`
            CREATE TABLE IF NOT EXISTS motivo_perda (
                CODIGO INT AUTO_INCREMENT PRIMARY KEY,
                DESCRICAO VARCHAR(255) NOT NULL
            );
        `);
    } catch (err) {
        console.error('[MOTIVO_PERDA] Erro ao verificar/criar tabela:', err.message);
    }
}
// Na primeira consulta de cada empresa (o banco depende da empresa da requisição)
require('../../databases/fachada').aoAbrirEmpresa(garantirTabela);

// Lista motivos de perda com paginação, busca e ordenação
module.exports.index = async function (req, res) {
    try {
        await garantirTabela();

        const offset = req.query.offset !== undefined ? parseInt(req.query.offset) : 0;
        const limit = req.query.limit !== undefined ? parseInt(req.query.limit) : 100;
        let campo = "codigo";
        let ordem = "asc";

        if (req.query.ordem !== undefined) {
            try {
                const req_ordem = JSON.parse(req.query.ordem);
                if (req_ordem[0] && req_ordem[0].campo !== undefined) {
                    campo = req_ordem[0].campo;
                }
                if (req_ordem[0] && req_ordem[0].ordem !== undefined) {
                    ordem = req_ordem[0].ordem;
                }
            } catch (e) {}
        }

        const where = [];
        if (req.query.texto !== undefined && req.query.texto !== '') {
            const decTexto = helper.verificarDecodificarPk(req.query.texto);
            where.push({
                [Op.or]: [
                    { codigo: { [Op.like]: `%${decTexto}%` } },
                    { descricao: { [Op.like]: `%${req.query.texto}%` } }
                ]
            });
        }

        let motivos = null;
        if (limit === -1) {
            motivos = await MotivoPerda.findAll({
                where: where.length > 0 ? { [Op.and]: where } : {},
                order: [[campo, ordem]]
            });
        } else {
            motivos = await MotivoPerda.findAll({
                where: where.length > 0 ? { [Op.and]: where } : {},
                offset: offset,
                limit: limit,
                order: [[campo, ordem]]
            });
        }

        res.json({ success: true, data: motivos || [] });
    } catch (err) {
        console.error('[MOTIVO_PERDA CONTROLLER] Erro no index:', err);
        res.status(500).json({ success: false, message: 'Erro ao listar motivos de perda.', error: err.message });
    }
};

// Busca motivo de perda por ID
module.exports.read = async function (req, res) {
    try {
        const idDec = helper.verificarDecodificarPk(req.params.id);
        const motivo = await MotivoPerda.findOne({
            where: { codigo: idDec }
        });

        if (!motivo) {
            return res.status(404).json({ success: false, message: 'Motivo de perda não encontrado.' });
        }

        res.json(motivo);
    } catch (err) {
        console.error('[MOTIVO_PERDA CONTROLLER] Erro no read:', err);
        res.status(500).json({ success: false, message: 'Erro ao consultar motivo de perda.', error: err.message });
    }
};

// Cria novo motivo de perda
module.exports.create = async function (req, res) {
    try {
        if (!req.body.descricao || String(req.body.descricao).trim() === '') {
            return res.status(400).json({ success: false, message: 'A descrição do motivo de perda é obrigatória.' });
        }

        const motivo = await MotivoPerda.create({
            descricao: String(req.body.descricao).trim()
        });

        res.json({ success: true, message: 'Motivo de perda cadastrado com sucesso.', data: motivo });
    } catch (err) {
        console.error('[MOTIVO_PERDA CONTROLLER] Erro no create:', err);
        res.status(500).json({ success: false, message: 'Erro ao cadastrar motivo de perda.', error: err.message });
    }
};

// Atualiza motivo de perda
module.exports.update = async function (req, res) {
    try {
        const idDec = helper.verificarDecodificarPk(req.params.id);
        const foundItem = await MotivoPerda.findOne({ where: { codigo: idDec } });

        if (!foundItem) {
            return res.status(404).json({ success: false, message: `Motivo de perda ${req.params.id} não encontrado.` });
        }

        if (req.body.descricao) {
            req.body.descricao = String(req.body.descricao).trim();
        }

        await foundItem.update(req.body);
        res.json({ success: true, message: `Motivo de perda ${req.params.id} atualizado com sucesso.`, data: foundItem });
    } catch (err) {
        console.error('[MOTIVO_PERDA CONTROLLER] Erro no update:', err);
        res.status(500).json({ success: false, message: 'Erro ao atualizar motivo de perda.', error: err.message });
    }
};

// Remove motivo(s) de perda
module.exports.delete = async function (req, res) {
    try {
        const id = req.params.id;
        const list_ids = [];

        String(id).split(',').forEach(function (value) {
            list_ids.push(helper.verificarDecodificarPk(value));
        });

        const deletedCount = await MotivoPerda.destroy({
            where: { codigo: { [Op.in]: list_ids } }
        });

        if (deletedCount > 0) {
            res.json({ success: true, message: `Motivo(s) de perda removido(s) com sucesso.` });
        } else {
            res.status(404).json({ success: false, message: `Nenhum motivo de perda encontrado para remoção.` });
        }
    } catch (err) {
        console.error('[MOTIVO_PERDA CONTROLLER] Erro no delete:', err);
        res.status(500).json({ success: false, message: 'Erro ao remover motivo de perda.', error: err.message });
    }
};
