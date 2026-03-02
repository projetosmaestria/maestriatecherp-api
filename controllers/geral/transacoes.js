const Op = require('sequelize').Op;
const Transacao = require('../../models/geral/transacoes');
const helper = require('../../utils/helper.util');
const TransacaoVendedor = require('../../models/auxiliares/transacao_vendedor');
const Serie = require('../../models/geral/series');
const RegraCFOP = require('../../models/geral/regra_cfop');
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
                ...([1, 2, 3, 4, 5].map(num => ({
                    model: Serie,
                    as: `Serie${num}`,
                    attributes: ['codigo', 'nome'],
                    required: false
                }))),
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
        
        const series = [1, 2, 3, 4, 5]
            .map(num => {
                const serie = transacaoPlain[`Serie${num}`];
                return serie ? { 
                    codigo: transacaoPlain[`serie${num}`], 
                    nome: serie.nome 
                } : null;
            })
            .filter(Boolean);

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
    let data_cadastro = new Date();
    req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
    const transacoes = await Transacao.create(req.body);
    res.json(transacoes);
}

module.exports.update = async function (req, res) {
    const id = req.params.id;

    const foundItem = await Transacao.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
    if (!foundItem) {
        res.send({
            message: `Transação ${id} não encontrada.`
        });
    }
    await foundItem.update(req.body)
        .then(num => {
            if (num) {
                res.send({
                    message: `Transação ${id} atualizada.`
                });
            } else {
                res.send({
                    message: `Transação ${id} não foi encontrada ou algum dado não pôde ser alterada!`
                });
            }
        })
        .catch(err => {
            res.status(500).send({
                message: "Erro na atualização da Transação " + id
            });
        });
}

module.exports.delete = async function (req, res) {
    const id = req.params.id;
    var list_ids = [];

    id.split(',').forEach(function (value) {
        list_ids.push(helper.verificarDecodificarPk(value));
    });

    await Transacao.destroy({ where: { codigo: { [Op.in]: list_ids } } })
        .then(num => {
            if (num > 0) {
                res.send({
                    message: `Transação(s) ${id} removida(s).`
                });
            } else {
                res.send({
                    message: `Transação(s) ${id} não encontrada(s)!`
                });
            }
        })
        .catch(err => {
            res.status(500).send({
                message: "Erro na remoção da(s) Transação(s) " + id
            });
        });
}

module.exports.getSeriesByTransacao = async function(req, res) {
    try {
        const filial = req.query.filial;
        
        if (!filial) {
            return res.status(400).json({
                success: false,
                message: 'O parâmetro filial é obrigatório'
            });
        }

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

module.exports.getCfopsByTransacao = async function(req, res) {
    try {
        const transacao = await Transacao.findOne({
            where: { 
                codigo: helper.verificarDecodificarPk(req.params.id)
            },
            attributes: [
                'cfop01', 'cfop02', 'cfop03', 'cfop04', 
                'cfop05', 'cfop06', 'cfop07', 'cfop08'
            ]
        });

        if (!transacao) {
            return res.status(404).json({
                success: false,
                message: 'Transação não encontrada'
            });
        }

        // Array para armazenar todos os CFOPs encontrados
        const cfopsEncontrados = [];

        // Percorrer cada campo CFOP (1 a 8)
        for (let i = 1; i <= 8; i++) {
            const cfopField = `cfop0${i}`;
            const cfopCodigo = transacao[cfopField];
            
            // Se tiver um código de CFOP válido (diferente de 0 e null)
            if (cfopCodigo && cfopCodigo > 0) {
                // Buscar o CFOP completo na tabela RegraCFOP
                const cfopCompleto = await RegraCFOP.findOne({
                    where: {
                        codigo: cfopCodigo
                    },
                    attributes: ['codigo', 'cfop', 'descricao', 'aplicacao']
                });
                
                if (cfopCompleto) {
                    cfopsEncontrados.push(cfopCompleto);
                }
            }
        }

        res.json({
            success: true,
            data: cfopsEncontrados
        });

    } catch (error) {
        console.error('Erro ao buscar CFOPs da transação:', error);
        res.status(500).json({
            success: false,
            message: 'Erro ao buscar CFOPs da transação',
            error: error.message
        });
    }
};