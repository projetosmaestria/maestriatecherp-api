const Op = require('sequelize').Op;
const Transacao = require('../../models/parametro/transacao');
const TransacaoVendedor = require('../../models/parametro/transacao_vendedor');
const Serie = require('../../models/geral/series');
const helper = require('../../utils/helper.util');
const PlanoFinanc = require('../../models/financeiro/plano_financeiro');
const Setor = require('../../models/compra/setor');
const CentroCusto = require('../../models/financeiro/centro_custo');

module.exports.index = async function (req, res) {
    try {
        // Parâmetros de paginação
        const offset = typeof req.query.offset === 'undefined' ? 0 : parseInt(req.query.offset);
        const limit = typeof req.query.limit === 'undefined' ? 100 : parseInt(req.query.limit);

        // Parâmetros de ordenação
        let campo = "codigo";
        let ordem = "desc";
        if (typeof req.query.ordem !== 'undefined') {
            const req_ordem = JSON.parse(req.query.ordem);
            if (typeof req_ordem[0].campo !== 'undefined') {
                campo = req_ordem[0].campo;
            }
            if (typeof req_ordem[0].ordem !== 'undefined') {
                ordem = req_ordem[0].ordem;
            }
        }

        // Construção dos filtros
        const where = [];
        
        // Filtro por filial
        if (typeof req.query.filial !== 'undefined' && req.query.filial !== '') {
            where.push({ filial: req.query.filial });
        }

        // Filtro por texto
        if (typeof req.query.texto !== 'undefined' && req.query.texto !== '') {
            const txt = req.query.texto;
            if (['"', ',', '.', '+', '-', '*'].includes(txt.substring(txt.length - 1)) && !isNaN(parseInt(txt))) {
                where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0, txt.length - 1)) } });
            } else {
                where.push(...helper.buscaTexto(txt, ['nome']));
            }
        }

        // Filtro por data
        if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial !== '') || 
            (typeof req.query.data_final !== 'undefined' && req.query.data_final !== '')) {
            if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial !== '') {
                where.push({ data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } });
            }
            if (typeof req.query.data_final !== 'undefined' && req.query.data_final !== '') {
                where.push({ data_cadastro: { [Op.lte]: `${req.query.data_final}` } });
            }
        }

        if (typeof req.query.ent_sai !== 'undefined' && req.query.ent_sai !== '') {
            where.push({ [Op.and]: { ent_sai: req.query.ent_sai } });
        }

        if (req.supervisor == "N" && (typeof req.query.filial !== 'undefined' && req.query.filial !== '')) {
            //queryOptions.include = { model: TransacaoVendedor, as: 'transacao_vendedor', where: { vendedor: req.userId } };
            //queryOptions.subQuery = false;

            let transacaoVend = await TransacaoVendedor.findAll({ where: { vendedor: req.userId, empresa: req.query.filial } })

            let ids = []
            for (let i = 0; i < transacaoVend.length; i++) {
                ids.push(transacaoVend[i].dataValues.cod_transacao)
            }

            if (ids.length > 0) {
                where.push({ [Op.and]: { codigo: { [Op.in]: ids } } })
            }
        }

        // Combinação dos filtros
        const finalWhere = where.length > 0 ? { [Op.and]: where } : {};

        // Configuração das associações
        const includeSeries = [1, 2, 3, 4, 5].map(num => ({
            model: Serie,
            as: `Serie${num}`,
            attributes: ['codigo', 'nome'],
            required: false
        }));

        const queryOptions = {
            where: finalWhere,
            order: [[campo, ordem]]
        };

        if (limit !== -1) {
            queryOptions.offset = offset;
            queryOptions.limit = limit;
        }

        const transacoes = await Transacao.findAll(queryOptions);
        const transacao_count = await Transacao.count(queryOptions);

        if (transacoes.length > 0) {
            for (let i = 0; i < transacoes.length; i++) {
                if (transacoes[i].centro_custo) {
                    let centro_custo = await PlanoFinanc.findOne({ where: { codigo: transacoes[i].centro_custo } });
                    if (centro_custo) {
                        transacoes[i].dataValues.centro_custo = centro_custo.dataValues;
                    }
                }
                if (transacoes[i].setor) {
                    let setor = await Setor.findOne({ where: { codigo: transacoes[i].setor } });
                    if (setor) {
                        transacoes[i].dataValues.setor = setor.dataValues;
                    }
                }
                if (transacoes[i].depart) {
                    let depart = await CentroCusto.findOne({ where: { codigo: transacoes[i].depart } });
                    if (depart) {
                        transacoes[i].dataValues.depart = depart.dataValues;
                    }
                }
            }
        }

        res.json({ 
            success: true,
            total: transacao_count, 
            data: transacoes 
        });

    } catch (error) {
        console.error('Erro no controller de transações:', error);
        res.status(500).json({ 
            success: false,
            message: 'Erro ao buscar transações',
            error: error.message 
        });
    }
};


module.exports.read = async function (req, res) {
    try {
        const transacao = await Transacao.findOne({ 
            where: { 
                codigo: helper.verificarDecodificarPk(req.params.id) 
            },
            include: [
                // Inclui as séries como antes
                ...([1, 2, 3, 4, 5].map(num => ({
                    model: Serie,
                    as: `Serie${num}`,
                    attributes: ['codigo', 'nome'],
                    required: false
                }))),
                // Inclui o PlanoFinanc para trazer centro_custo
                {
                    model: PlanoFinanc,
                    as: 'PlanoFinanc',
                    attributes: ['codigo', 'nome', 'centro_custo'],
                    required: false
                }
            ]
        });

        if (!transacao) {
            return res.status(404).json({
                success: false,
                message: 'Transação não encontrada'
            });
        }

        const transacaoPlain = transacao.get({ plain: true });
        
        // Extrai as séries associadas
        const series = [1, 2, 3, 4, 5]
            .map(num => {
                const serie = transacaoPlain[`Serie${num}`];
                return serie ? { 
                    codigo: transacaoPlain[`serie${num}`], 
                    nome: serie.nome 
                } : null;
            })
            .filter(Boolean);

        // Extrai informações do PlanoFinanc
        const planoFinanc = transacaoPlain.PlanoFinanc ? {
            codigo: transacaoPlain.PlanoFinanc.codigo,
            nome: transacaoPlain.PlanoFinanc.nome,
            centro_custo: transacaoPlain.PlanoFinanc.centro_custo
        } : null;

        res.json({
            success: true,
            data: {
                ...transacaoPlain,
                series,
                planoFinanc
            }
        });

    } catch (error) {
        console.error('Erro ao buscar transação:', error);
        res.status(500).json({
            success: false,
            message: 'Erro ao buscar transação',
            error: error.message
        });
    }
};

module.exports.create = async function (req, res) {
    try {
        req.body.data_cadastro = new Date().toISOString().split('T')[0];
        const transacao = await Transacao.create(req.body);

        res.status(201).json({
            success: true,
            message: 'Transação criada com sucesso',
            data: transacao
        });

    } catch (error) {
        console.error('Erro ao criar transação:', error);
        res.status(500).json({
            success: false,
            message: 'Erro ao criar transação',
            error: error.message
        });
    }
};

module.exports.update = async function (req, res) {
    try {
        const id = helper.verificarDecodificarPk(req.params.id);
        const foundItem = await Transacao.findOne({ where: { codigo: id } });

        if (!foundItem) {
            return res.status(404).json({
                success: false,
                message: `Transação ${id} não encontrada.`
            });
        }

        await foundItem.update(req.body);
        
        res.json({
            success: true,
            message: `Transação ${id} atualizada com sucesso.`,
            data: foundItem
        });

    } catch (error) {
        console.error('Erro ao atualizar transação:', error);
        res.status(500).json({
            success: false,
            message: 'Erro ao atualizar transação',
            error: error.message
        });
    }
};

module.exports.delete = async function (req, res) {
    try {
        const ids = req.params.id.split(',').map(id => helper.verificarDecodificarPk(id));
        const deletedCount = await Transacao.destroy({ 
            where: { 
                codigo: { [Op.in]: ids } 
            } 
        });

        if (deletedCount === 0) {
            return res.status(404).json({
                success: false,
                message: 'Nenhuma transação encontrada para exclusão'
            });
        }

        res.json({
            success: true,
            message: `${deletedCount} transação(s) removida(s) com sucesso.`
        });

    } catch (error) {
        console.error('Erro ao excluir transação:', error);
        res.status(500).json({
            success: false,
            message: 'Erro ao excluir transação',
            error: error.message
        });
    }
};

module.exports.getSeriesByTransacao = async function(req, res) {
    try {
        const filial = req.query.filial; // Agora recebendo a filial como query param
        
        if (!filial) {
            return res.status(400).json({
                success: false,
                message: 'O parâmetro filial é obrigatório'
            });
        }

        // Busca a transação específica (código + filial)
        const transacao = await Transacao.findOne({
            where: { 
                codigo: helper.verificarDecodificarPk(req.params.id),
                filial: filial
            },
            attributes: ['serie1', 'serie2', 'serie3', 'serie4', 'serie5', 'filial']
        });

        if (!transacao) {
            return res.status(404).json({
                success: false,
                message: 'Transação não encontrada para a filial especificada'
            });
        }

        // Restante do código permanece igual...
        const seriesIds = [
            transacao.serie1,
            transacao.serie2, 
            transacao.serie3,
            transacao.serie4,
            transacao.serie5
        ].filter(Boolean);

        const series = await Serie.findAll({
            where: { 
                [Op.and]: [
                    { codigo: { [Op.in]: seriesIds } },
                    { filial: transacao.filial }
                ]
            },
            attributes: ['codigo', 'nome']
        });

        res.json({
            success: true,
            data: series
        });

    } catch (error) {
        console.error('Erro ao buscar séries da transação:', error);
        res.status(500).json({
            success: false,
            message: 'Erro ao buscar séries da transação',
            error: error.message
        });
    }
};