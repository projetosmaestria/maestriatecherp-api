const Op = require('sequelize').Op;
const dbFinanceiro = require('../../databases/sq_financeiro');
const DreModelo = require('../../models/financeiro/dre_modelo');
const DreModeloBloco = require('../../models/financeiro/dre_modelo_bloco');
const DreModeloBlocoConta = require('../../models/financeiro/dre_modelo_bloco_conta');
const DreModeloBlocoFormula = require('../../models/financeiro/dre_modelo_bloco_formula');
const DreVariavel = require('../../models/financeiro/dre_variavel');
const helper = require('../../utils/helper.util');

/**
 * Formata um registro de bloco para a estrutura consumida pelo front-end
 */
function formatarBlocoParaFront(bloco, contas = [], formula = []) {
    let contasList = [];
    if (contas && contas.length > 0) {
        contasList = contas.map(c => c.cod_contabil || c.COD_CONTABIL);
    } else if (bloco.contas) {
        try {
            contasList = typeof bloco.contas === 'string' ? JSON.parse(bloco.contas) : bloco.contas;
        } catch (e) {
            contasList = [];
        }
    }

    let formulaList = [];
    if (formula && formula.length > 0) {
        formulaList = formula.map(f => ({
            bloco_ordem: f.bloco_ordem || f.BLOCO_ORDEM,
            operador: f.operador || f.OPERADOR || '+'
        }));
    } else if (bloco.formula) {
        try {
            formulaList = typeof bloco.formula === 'string' ? JSON.parse(bloco.formula) : bloco.formula;
        } catch (e) {
            formulaList = [];
        }
    }

    return {
        codigo: bloco.codigo,
        ordem: bloco.ordem,
        nome: bloco.nome,
        tipo: bloco.tipo,
        sinal: bloco.sinal || '+',
        destaque: bloco.destaque === 'S',
        variavel_id: bloco.variavel_id || null,
        variavel_identificador: bloco.variavel ? bloco.variavel.identificador : null,
        variavel_nome: bloco.variavel ? bloco.variavel.nome : null,
        contas: contasList,
        formula: formulaList
    };
}

module.exports.index = async function (req, res) {
    try {
        let offset = 0;
        if (typeof req.query.offset !== 'undefined') {
            offset = parseInt(req.query.offset, 10) || 0;
        }

        let limit = 100;
        if (typeof req.query.limit !== 'undefined') {
            limit = parseInt(req.query.limit, 10);
        }

        let campo = "codigo";
        let ordem = "desc";
        if (typeof req.query.ordem !== 'undefined') {
            try {
                const req_ordem = JSON.parse(req.query.ordem);
                if (req_ordem && req_ordem[0] && req_ordem[0].campo) {
                    campo = req_ordem[0].campo;
                }
                if (req_ordem && req_ordem[0] && req_ordem[0].ordem) {
                    ordem = req_ordem[0].ordem;
                }
            } catch (e) {
                // Mantém ordenação padrão
            }
        }

        let where = [];
        where = helper.tratarBuscaTextoOuCodigo(req.query.texto, ['codigo', 'nome', 'descricao'], where);

        if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial !== '') ||
            (typeof req.query.data_final !== 'undefined' && req.query.data_final !== '')) {
            if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial !== '') {
                where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial} 00:00:00` } } });
            }
            if (typeof req.query.data_final !== 'undefined' && req.query.data_final !== '') {
                where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final} 23:59:59` } } });
            }
        }

        if (typeof req.query.ativo !== 'undefined' && req.query.ativo !== '') {
            where.push({ ativo: `${req.query.ativo}` });
        }

        let order_obj = [[campo, ordem]];
        let modelos = null;

        if (limit === -1) {
            modelos = await DreModelo.findAll({ where: where, order: order_obj });
        } else {
            modelos = await DreModelo.findAll({ where: where, offset: offset, limit: limit, order: order_obj });
        }

        const total = await DreModelo.count({ where: where });
        return res.json({ total: total, data: modelos });

    } catch (error) {
        console.error("Erro ao listar modelos de DRE:", error);
        return res.status(500).json({ error: "Erro ao listar modelos de DRE", message: error.message });
    }
};

module.exports.read = async function (req, res) {
    try {
        const codigo = helper.verificarDecodificarPk(req.params.id);
        const modelo = await DreModelo.findOne({
            where: { codigo: codigo }
        });

        if (!modelo) {
            return res.status(404).json({ message: `Modelo de DRE #${req.params.id} não encontrado.` });
        }

        // Busca blocos ordenados por ordem ASC com suas contas e formulas relacionadas
        const blocosDb = await DreModeloBloco.findAll({
            where: { dre_modelo_id: codigo },
            order: [['ordem', 'ASC']],
            include: [
                { model: DreModeloBlocoConta, as: 'contas_rel' },
                { model: DreModeloBlocoFormula, as: 'formula_rel', order: [['codigo', 'ASC']] },
                { model: DreVariavel, as: 'variavel' }
            ]
        });

        const blocosFormatados = blocosDb.map(b => {
            return formatarBlocoParaFront(b, b.contas_rel, b.formula_rel);
        });

        const resultado = modelo.toJSON();
        resultado.blocos = blocosFormatados;

        return res.json(resultado);
    } catch (error) {
        console.error("Erro ao buscar modelo de DRE:", error);
        return res.status(500).json({ error: "Erro ao buscar modelo de DRE", message: error.message });
    }
};

module.exports.create = async function (req, res) {
    const transaction = await dbFinanceiro.transaction();
    try {
        const { nome, descricao, ativo, blocos } = req.body;

        if (!nome || !String(nome).trim()) {
            await transaction.rollback();
            return res.status(400).json({ message: "O nome do modelo de DRE é obrigatório." });
        }

        const novoModelo = await DreModelo.create({
            nome: String(nome).trim(),
            descricao: descricao ? String(descricao).trim() : null,
            ativo: (ativo === 'N') ? 'N' : 'S',
            data_cadastro: new Date()
        }, { transaction });

        if (Array.isArray(blocos) && blocos.length > 0) {
            for (let i = 0; i < blocos.length; i++) {
                const b = blocos[i];
                const ordem = parseInt(b.ordem, 10) || (i + 1);
                const nomeBloco = b.nome ? String(b.nome).trim() : `Bloco ${ordem}`;
                const tipo = b.tipo || 'contas';
                const sinal = (b.sinal === '-') ? '-' : '+';
                const destaque = (b.destaque === true || b.destaque === 'S') ? 'S' : 'N';
                const variavelId = (tipo === 'variavel' && b.variavel_id) ? parseInt(b.variavel_id, 10) : null;

                const contasArray = (tipo === 'contas' && Array.isArray(b.contas)) ? b.contas : [];
                const formulaArray = (tipo === 'formula' && Array.isArray(b.formula)) ? b.formula : [];

                const blocoCriado = await DreModeloBloco.create({
                    dre_modelo_id: novoModelo.codigo,
                    ordem: ordem,
                    nome: nomeBloco,
                    tipo: tipo,
                    sinal: sinal,
                    destaque: destaque,
                    variavel_id: variavelId,
                    contas: contasArray.length > 0 ? JSON.stringify(contasArray) : null,
                    formula: formulaArray.length > 0 ? JSON.stringify(formulaArray) : null
                }, { transaction });

                // Insere contas individualmente na tabela normalizada
                if (contasArray.length > 0) {
                    const contasToInsert = contasArray.map(cod => ({
                        bloco_id: blocoCriado.codigo,
                        cod_contabil: String(cod).trim()
                    }));
                    await DreModeloBlocoConta.bulkCreate(contasToInsert, { transaction });
                }

                // Insere formulas individualmente na tabela normalizada
                if (formulaArray.length > 0) {
                    const formulasToInsert = formulaArray.map(f => ({
                        bloco_id: blocoCriado.codigo,
                        bloco_ordem: parseInt(f.bloco_ordem, 10) || 1,
                        operador: (f.operador === '-') ? '-' : '+'
                    }));
                    await DreModeloBlocoFormula.bulkCreate(formulasToInsert, { transaction });
                }
            }
        }

        await transaction.commit();

        // Recarrega o modelo completo para retorno
        const modeloCriado = await DreModelo.findOne({ where: { codigo: novoModelo.codigo } });
        const blocosDb = await DreModeloBloco.findAll({
            where: { dre_modelo_id: novoModelo.codigo },
            order: [['ordem', 'ASC']],
            include: [
                { model: DreModeloBlocoConta, as: 'contas_rel' },
                { model: DreModeloBlocoFormula, as: 'formula_rel', order: [['codigo', 'ASC']] },
                { model: DreVariavel, as: 'variavel' }
            ]
        });

        const resultado = modeloCriado.toJSON();
        resultado.blocos = blocosDb.map(b => formatarBlocoParaFront(b, b.contas_rel, b.formula_rel));

        return res.status(201).json(resultado);
    } catch (error) {
        await transaction.rollback();
        console.error("Erro ao criar modelo de DRE:", error);
        return res.status(500).json({ error: "Erro ao criar modelo de DRE", message: error.message });
    }
};

module.exports.update = async function (req, res) {
    const transaction = await dbFinanceiro.transaction();
    try {
        const codigo = helper.verificarDecodificarPk(req.params.id);
        const modelo = await DreModelo.findOne({ where: { codigo: codigo } });

        if (!modelo) {
            await transaction.rollback();
            return res.status(404).json({ message: `Modelo de DRE #${req.params.id} não encontrado.` });
        }

        const { nome, descricao, ativo, blocos } = req.body;
        const dadosAtualizar = {};

        if (typeof nome !== 'undefined') {
            dadosAtualizar.nome = String(nome).trim();
        }

        if (typeof descricao !== 'undefined') {
            dadosAtualizar.descricao = descricao ? String(descricao).trim() : null;
        }

        if (typeof ativo !== 'undefined') {
            dadosAtualizar.ativo = (ativo === 'N') ? 'N' : 'S';
        }

        await modelo.update(dadosAtualizar, { transaction });

        // Se blocos foram enviados, substitui os blocos existentes
        if (typeof blocos !== 'undefined' && Array.isArray(blocos)) {
            // Remove os blocos existentes (as tabelas filhas são excluídas via CASCADE)
            await DreModeloBloco.destroy({
                where: { dre_modelo_id: codigo },
                transaction
            });

            for (let i = 0; i < blocos.length; i++) {
                const b = blocos[i];
                const ordem = parseInt(b.ordem, 10) || (i + 1);
                const nomeBloco = b.nome ? String(b.nome).trim() : `Bloco ${ordem}`;
                const tipo = b.tipo || 'contas';
                const sinal = (b.sinal === '-') ? '-' : '+';
                const destaque = (b.destaque === true || b.destaque === 'S') ? 'S' : 'N';
                const variavelId = (tipo === 'variavel' && b.variavel_id) ? parseInt(b.variavel_id, 10) : null;

                const contasArray = (tipo === 'contas' && Array.isArray(b.contas)) ? b.contas : [];
                const formulaArray = (tipo === 'formula' && Array.isArray(b.formula)) ? b.formula : [];

                const blocoCriado = await DreModeloBloco.create({
                    dre_modelo_id: codigo,
                    ordem: ordem,
                    nome: nomeBloco,
                    tipo: tipo,
                    sinal: sinal,
                    destaque: destaque,
                    variavel_id: variavelId,
                    contas: contasArray.length > 0 ? JSON.stringify(contasArray) : null,
                    formula: formulaArray.length > 0 ? JSON.stringify(formulaArray) : null
                }, { transaction });

                // Insere contas individualmente
                if (contasArray.length > 0) {
                    const contasToInsert = contasArray.map(cod => ({
                        bloco_id: blocoCriado.codigo,
                        cod_contabil: String(cod).trim()
                    }));
                    await DreModeloBlocoConta.bulkCreate(contasToInsert, { transaction });
                }

                // Insere formulas individualmente
                if (formulaArray.length > 0) {
                    const formulasToInsert = formulaArray.map(f => ({
                        bloco_id: blocoCriado.codigo,
                        bloco_ordem: parseInt(f.bloco_ordem, 10) || 1,
                        operador: (f.operador === '-') ? '-' : '+'
                    }));
                    await DreModeloBlocoFormula.bulkCreate(formulasToInsert, { transaction });
                }
            }
        }

        await transaction.commit();

        // Recarrega os dados completos para retorno
        const modeloAtualizado = await DreModelo.findOne({ where: { codigo: codigo } });
        const blocosDb = await DreModeloBloco.findAll({
            where: { dre_modelo_id: codigo },
            order: [['ordem', 'ASC']],
            include: [
                { model: DreModeloBlocoConta, as: 'contas_rel' },
                { model: DreModeloBlocoFormula, as: 'formula_rel', order: [['codigo', 'ASC']] },
                { model: DreVariavel, as: 'variavel' }
            ]
        });

        const resultado = modeloAtualizado.toJSON();
        resultado.blocos = blocosDb.map(b => formatarBlocoParaFront(b, b.contas_rel, b.formula_rel));

        return res.json({
            message: `Modelo de DRE #${req.params.id} atualizado com sucesso.`,
            data: resultado
        });
    } catch (error) {
        await transaction.rollback();
        console.error("Erro ao atualizar modelo de DRE:", error);
        return res.status(500).json({ error: "Erro ao atualizar modelo de DRE", message: error.message });
    }
};

module.exports.delete = async function (req, res) {
    try {
        const id = req.params.id;
        const list_ids = [];

        id.split(',').forEach(function (value) {
            list_ids.push(helper.verificarDecodificarPk(value));
        });

        // Graças ao ON DELETE CASCADE no banco, apagar o modelo remove blocos, contas e fórmulas
        const num = await DreModelo.destroy({ where: { codigo: { [Op.in]: list_ids } } });

        if (num > 0) {
            return res.json({ message: `${num} modelo(s) de DRE removido(s) com sucesso.` });
        } else {
            return res.status(404).json({ message: `Modelo(s) de DRE #${id} não encontrado(s).` });
        }
    } catch (error) {
        console.error("Erro ao remover modelo de DRE:", error);
        return res.status(500).json({ error: "Erro ao remover modelo de DRE", message: error.message });
    }
};
