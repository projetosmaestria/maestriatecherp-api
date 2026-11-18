const service = require('../../services/financeiro/open_finance_contas_ativas');

// Só consulta: contas ativas no Open Finance da empresa do CNPJ da URL.
exports.listar = async (req, res) => {
    try {
        res.json(await service.listar());
    } catch (erro) {
        console.error('[Open Finance] Erro ao listar as contas ativas:', erro);
        res.status(500).json({ message: 'Não foi possível consultar as contas do Open Finance.' });
    }
};
