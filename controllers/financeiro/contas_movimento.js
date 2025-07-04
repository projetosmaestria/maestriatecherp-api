const Op = require("sequelize").Op;
const contasMovimento = require("../../models/financeiro/contas_movimento");
const mvConta = require("../../models/financeiro/mv_conta");
const helper = require("../../utils/helper.util");
const { Sequelize } = require("sequelize");

async function getSaldosAgrupados(contasIds, dataInicial) {
    if (!dataInicial || !contasIds.length) {
        return {};
    }

    const dataAnterior = new Date(dataInicial);
    dataAnterior.setDate(dataAnterior.getDate() - 1);
    const dataAnteriorStr = dataAnterior.toISOString().split('T')[0];

    const contasValidas = await contasMovimento.findAll({
        attributes: ['codigo'],
        where: {
            codigo: contasIds,
            tipo_conta: { [Op.ne]: 'C' }
        },
        raw: true
    });

    const contasIdsFiltradas = contasValidas.map(conta => conta.codigo);

    if (!contasIdsFiltradas.length) {
        const resultados = {};
        contasIds.forEach(id => {
            resultados[id] = { saldo: 0, movimentos: [] };
        });
        return resultados;
    }

    const saldosAnteriores = await mvConta.findAll({
        attributes: [
            'conta',
            [Sequelize.literal(`
                SUM(CASE WHEN credito_debito = 'C' AND 
                    data_conciliacao IS NOT NULL AND 
                    data_conciliacao != '0000-00-00' AND 
                    data_conciliacao != '1899-12-30' 
                THEN valor ELSE 0 END)`), 'total_creditos'],
            [Sequelize.literal(`
                SUM(CASE WHEN credito_debito = 'D' AND 
                    data_conciliacao IS NOT NULL AND 
                    data_conciliacao != '0000-00-00' AND 
                    data_conciliacao != '1899-12-30' 
                THEN valor ELSE 0 END)`), 'total_debitos']
        ],
        where: {
            conta: contasIdsFiltradas,
            data_mvto: { [Op.lt]: dataAnteriorStr },
            data_conciliacao: { 
                [Op.lt]: dataAnteriorStr,
                [Op.ne]: null,
                [Op.notIn]: ['0000-00-00', '1899-12-30']
            }
        },
        group: ['conta'],
        raw: true
    });

    const resultados = {};
    saldosAnteriores.forEach(item => {
        resultados[item.conta] = {
            saldo: (parseFloat(item.total_creditos || 0) - parseFloat(item.total_debitos || 0)),
            movimentos: []
        };
    });

    contasIds.forEach(id => {
        if (!resultados[id]) {
            resultados[id] = { saldo: 0, movimentos: [] };
        }
    });

    return resultados;
}

async function getMovimentosPeriodo(contasIds, dataInicial, dataFinal) {
    if (!contasIds.length) return {};

    // Primeiro filtramos as contas válidas
    const contasValidas = await contasMovimento.findAll({
        attributes: ['codigo'],
        where: {
            codigo: contasIds,
            tipo_conta: { [Op.ne]: 'C' }
        },
        raw: true
    });

    const contasIdsFiltradas = contasValidas.map(conta => conta.codigo);

    if (!contasIdsFiltradas.length) {
        const resultados = {};
        contasIds.forEach(id => {
            resultados[id] = { entradas: 0, saidas: 0 };
        });
        return resultados;
    }

    const movimentos = await mvConta.findAll({
        attributes: [
            'conta',
            [Sequelize.literal(`
                SUM(CASE WHEN credito_debito = 'C' AND 
                    data_conciliacao IS NOT NULL AND 
                    data_conciliacao != '0000-00-00' AND 
                    data_conciliacao != '1899-12-30' 
                THEN valor ELSE 0 END)`), 'entradas'],
            [Sequelize.literal(`
                SUM(CASE WHEN credito_debito = 'D' AND 
                    data_conciliacao IS NOT NULL AND 
                    data_conciliacao != '0000-00-00' AND 
                    data_conciliacao != '1899-12-30' 
                THEN valor ELSE 0 END)`), 'saidas']
        ],
        where: {
            conta: contasIdsFiltradas,  // Usamos apenas as contas filtradas
            data_mvto: {
                [Op.between]: [
                    new Date(dataInicial || "1970-01-01"),
                    new Date(dataFinal || new Date())
                ]
            },
            data_conciliacao: {
                [Op.between]: [
                    new Date(dataInicial || "1970-01-01"),
                    new Date(dataFinal || new Date())
                ],
                [Op.ne]: null,
                [Op.notIn]: ['0000-00-00', '1899-12-30']
            }
        },
        group: ['conta'],
        raw: true
    });

    const resultados = {};
    movimentos.forEach(item => {
        resultados[item.conta] = {
            entradas: parseFloat(item.entradas || 0),
            saidas: parseFloat(item.saidas || 0)
        };
    });

    // Preencher contas sem movimento no período
    contasIds.forEach(id => {
        if (!resultados[id]) {
            resultados[id] = { entradas: 0, saidas: 0 };
        }
    });

    return resultados;
}

module.exports.index = async function (req, res) {
    try {
        const offset = typeof req.query.offset === "undefined" ? 0 : parseInt(req.query.offset);
        const limit = typeof req.query.limit === "undefined" ? 100 : parseInt(req.query.limit);

        let campo = "codigo";
        let ordem = "desc";
        if (typeof req.query.ordem !== "undefined") {
            const req_ordem = JSON.parse(req.query.ordem);
            if (req_ordem[0].campo) campo = req_ordem[0].campo;
            if (req_ordem[0].ordem) ordem = req_ordem[0].ordem;
        }

        // Construção do where
         const where = {
            tipo_conta: { [Op.ne]: 'C' }
        };

        if (req.query.filial && req.query.filial !== "") {
            where.filial = req.query.filial;
        }
        
        if (req.query.ativa && req.query.ativa !== "") {
            where.ativa = req.query.ativa;
        }

        if (typeof req.query.texto !== "undefined" && req.query.texto != "") {
            let txt = req.query.texto;
            if (['"', ",", ".", "+", "-", "*"].includes(txt.substring(txt.length - 1))) {
                where.codigo = helper.verificarDecodificarPk(txt.substring(0, txt.length - 1));
            } else {
                Object.assign(where, helper.buscaTexto(txt, ["nome"]));
            }
        }

        // Consulta principal
        const queryOptions = {
            where: where,
            order: [[campo, ordem]]
        };

        if (limit !== -1) {
            queryOptions.offset = offset;
            queryOptions.limit = limit;
        }

        // Obter contas e contagem em paralelo
        const [contas_movimento_count, contas_movimento] = await Promise.all([
            contasMovimento.count({ where }),
            contasMovimento.findAll(queryOptions)
        ]);

        const contasIds = contas_movimento.map(conta => conta.codigo);

        // Obter todos os dados em consultas paralelas agrupadas
        const [saldosAnteriores, movimentosPeriodo] = await Promise.all([
            getSaldosAgrupados(contasIds, req.query.data_inicial),
            getMovimentosPeriodo(contasIds, req.query.data_inicial, req.query.data_final)
        ]);

        // Montar resposta
        const contasCompleto = contas_movimento.map(conta => {
            const contaJson = conta.toJSON();
            const contaId = conta.codigo;
            
            const saldoAnterior = saldosAnteriores[contaId]?.saldo || 0;
            const { entradas = 0, saidas = 0 } = movimentosPeriodo[contaId] || {};
            const saldoAtual = saldoAnterior + entradas - saidas;

            contaJson.movimentos = {
                entradas,
                saidas,
                saldo: saldoAtual,
                saldo_anterior: saldoAnterior
            };

            contaJson.saldo_conciliado = saldoAtual;

            return contaJson;
        });

        res.json({
            total: contas_movimento_count,
            data: contasCompleto,
        });
    } catch (error) {
        console.error("Erro ao buscar Contas Movimento:", error);
        res.status(500).json({ error: "Erro interno no servidor" });
    }
};

module.exports.read = async function (req, res) {
    try {
        const conta = await contasMovimento.findOne({
            where: { codigo: helper.verificarDecodificarPk(req.params.id) },
        });

        if (!conta) {
            return res.status(404).json({ message: "Contas Movimento não encontrado." });
        }

        // Obtém saldo anterior (até o dia anterior à data atual)
        const dataAtual = new Date();
        const { saldo: saldoAnterior } = await getSaldoAnterior(
            conta.codigo, 
            dataAtual.toISOString().split('T')[0]
        );

        // Busca movimentos do mês atual
        const primeiroDiaMes = new Date(dataAtual.getFullYear(), dataAtual.getMonth(), 1);
        const movimentosMesAtual = await mvConta.findAll({
            where: {
                conta: conta.codigo,
                data_mvto: {
                    [Op.gte]: primeiroDiaMes,
                    [Op.lte]: dataAtual
                }
            },
            order: [['data_mvto', 'ASC']]
        });

        // Calcula entradas e saídas do mês atual
        let totalEntradas = 0;
        let totalSaidas = 0;

        movimentosMesAtual.forEach((mov) => {
            if (mov.credito_debito === "C") {
                totalEntradas += parseFloat(mov.valor) || 0;
            } else if (mov.credito_debito === "D") {
                totalSaidas += parseFloat(mov.valor) || 0;
            }
        });

        // Calcula saldo atual
        const saldoAtual = saldoAnterior + totalEntradas - totalSaidas;

        const contaCompleta = {
            ...conta.toJSON(),
            movimentos: {
                entradas: totalEntradas,
                saidas: totalSaidas,
                saldo: saldoAtual,
                saldo_anterior: saldoAnterior,
            },
        };

        res.json(contaCompleta);
    } catch (error) {
        console.error("Erro ao buscar Contas Movimento:", error);
        res.status(500).json({ error: "Erro interno no servidor" });
    }
};

module.exports.create = async function (req, res) {
    let data_cadastro = new Date();
    req.body.data_cadastro = data_cadastro.toISOString().split("T")[0];
    const contas_movimento = await contasMovimento.create(req.body);
    res.json(contas_movimento);
};

module.exports.update = async function (req, res) {
    const id = req.params.id;

    const foundItem = await contasMovimento.findOne({
        where: { codigo: helper.verificarDecodificarPk(id) },
    });
    if (!foundItem) {
        res.send({
            message: `Contas Movimento ${id} não encontrado.`,
        });
    }

    await foundItem
        .update(req.body)
        .then((num) => {
            if (num) {
                res.send({
                    message: `Contas Movimento ${id} atualizado.`,
                });
            } else {
                res.send({
                    message: `Contas Movimento ${id} não foi encontrado ou algum dado não pôde ser alterado!`,
                });
            }
        })
        .catch((err) => {
            res.status(500).send({
                message: "Erro na atualização do Contas Movimento " + id,
            });
        });
};

module.exports.delete = async function (req, res) {
    const id = req.params.id;
    var list_ids = [];

    id.split(",").forEach(function (value) {
        list_ids.push(helper.verificarDecodificarPk(value));
    });
    await contasMovimento
        .destroy({ where: { codigo: { [Op.in]: list_ids } } })
        .then((num) => {
            if (num > 0) {
                res.send({
                    message: `Contas Movimento(s) ${id} removido(s).`,
                });
            } else {
                res.send({
                    message: `Contas Movimento(s) ${id} não encontrado(s)!`,
                });
            }
        })
        .catch((err) => {
            res.status(500).send({
                message: "Erro na remoção do(s) Contas Movimento(s) " + id,
            });
        });
};