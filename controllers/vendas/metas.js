const Op = require("sequelize").Op;
const Metas = require("../../models/vendas/metas");
const MetasVendedor = require("../../models/vendas/metas_vendedor");

// Controller responsavel pela consulta, cadastro e manutencao das metas de vendas
// OBSOLETO desde 02/12/2026: nenhuma tela usa mais (o Dashboard de vendedores passou para GET /meta_venda/periodo e o
// cadastro para /meta_venda); não confere permissão nem empresas liberadas. Remover depois de confirmar que nada externo chama.
module.exports.index = async function (req, res) {
    try {
        let where = {};
        
        if (req.query.ativo) {
            where.ativo = req.query.ativo;
        }
        
        // Filtra pela filial caso fornecido
        if (typeof req.query.filial !== "undefined" && req.query.filial !== "" && req.query.filial !== "0") {
            where[Op.or] = [
                { lig_id_filial: req.query.filial },
                { lig_id_filial: 0 }
            ];
        }

        // Filtra pelo intervalo de datas fornecido (metas vigentes no periodo)
        if (req.query.data_inicial && req.query.data_final) {
            where.data_inicial = { [Op.lte]: req.query.data_final };
            where.data_final = { [Op.gte]: req.query.data_inicial };
        }

        let whereVendedor = {};
        let vendParam = req.query.vendedor || req.query.vend1;
        if (typeof vendParam !== "undefined" && vendParam !== "" && vendParam !== "0") {
            if (typeof vendParam === "string" && vendParam.includes(",")) {
                vendParam = vendParam.split(",").map(v => v.trim()).filter(Boolean);
            }
            if (Array.isArray(vendParam)) {
                whereVendedor.lig_id_vendedor = { [Op.in]: vendParam };
            } else {
                whereVendedor.lig_id_vendedor = vendParam;
            }
        }

        const metas = await Metas.findAll({
            where: where,
            include: [{
                model: MetasVendedor,
                as: 'vendedores',
                where: Object.keys(whereVendedor).length > 0 ? whereVendedor : undefined,
                required: Object.keys(whereVendedor).length > 0
            }]
        });

        // Calcula o valor total acumulado das metas filtradas
        let total_meta = 0;
        metas.forEach(meta => {
            if (meta.vendedores && meta.vendedores.length > 0) {
                meta.vendedores.forEach(v => {
                    total_meta += parseFloat(v.valor_meta || 0);
                });
            }
        });

        res.json({
            total: metas.length,
            total_meta: total_meta,
            data: metas
        });
    } catch (error) {
        console.error("Erro ao buscar metas:", error);
        res.status(500).json({ error: "Erro interno ao buscar metas." });
    }
};

module.exports.read = async function (req, res) {
    try {
        const meta = await Metas.findOne({
            where: { id_meta: req.params.id },
            include: [{ model: MetasVendedor, as: 'vendedores' }]
        });

        if (!meta) {
            return res.status(404).json({ message: "Meta nao encontrada." });
        }

        res.json(meta);
    } catch (error) {
        console.error("Erro ao ler meta:", error);
        res.status(500).json({ error: "Erro interno no servidor." });
    }
};

module.exports.create = async function (req, res) {
    try {
        const { vendedores, ...dataMeta } = req.body;
        const novaMeta = await Metas.create(dataMeta);

        if (vendedores && Array.isArray(vendedores)) {
            const itensVendedor = vendedores.map(v => ({
                ...v,
                lig_id_meta: novaMeta.id_meta
            }));
            await MetasVendedor.bulkCreate(itensVendedor);
        }

        res.status(201).json(novaMeta);
    } catch (error) {
        console.error("Erro ao criar meta:", error);
        res.status(500).json({ error: "Erro ao criar meta." });
    }
};

module.exports.update = async function (req, res) {
    try {
        const { vendedores, ...dataMeta } = req.body;
        await Metas.update(dataMeta, { where: { id_meta: req.params.id } });

        if (vendedores && Array.isArray(vendedores)) {
            await MetasVendedor.destroy({ where: { lig_id_meta: req.params.id } });
            const itensVendedor = vendedores.map(v => ({
                ...v,
                lig_id_meta: req.params.id
            }));
            await MetasVendedor.bulkCreate(itensVendedor);
        }

        res.json({ message: "Meta atualizada com sucesso." });
    } catch (error) {
        console.error("Erro ao atualizar meta:", error);
        res.status(500).json({ error: "Erro ao atualizar meta." });
    }
};

module.exports.delete = async function (req, res) {
    try {
        await MetasVendedor.destroy({ where: { lig_id_meta: req.params.id } });
        await Metas.destroy({ where: { id_meta: req.params.id } });
        res.json({ message: "Meta removida com sucesso." });
    } catch (error) {
        console.error("Erro ao remover meta:", error);
        res.status(500).json({ error: "Erro ao remover meta." });
    }
};
