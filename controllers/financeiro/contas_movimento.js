const Op = require("sequelize").Op;
const contasMovimento = require("../../models/financeiro/contas_movimento");
const mvConta = require("../../models/financeiro/mv_conta");
const helper = require("../../utils/helper.util");

async function getSaldoAnterior(contaId, dataInicial, tipoConsulta) {
    if (!dataInicial) {
        return { saldo: 0, movimentos: [] };
    }

    const dataAnterior = new Date(dataInicial);
    dataAnterior.setDate(dataAnterior.getDate() - 1);

    const where = { 
        conta: contaId,
        data_mvto: {
            [Op.lte]: dataAnterior
        }
    };

    // Filtro adicional APENAS se tipoConsulta for 'conciliado'
    if (tipoConsulta === 'conciliado') {
        where.data_conciliacao = {
            [Op.not]: null,
            [Op.lte]: dataAnterior
        };
    }

    const movimentos = await mvConta.findAll({
        where: where,
        order: [['data_mvto', 'ASC']]
    });

    let saldo = 0;
    movimentos.forEach(mov => {
        if (mov.credito_debito === 'C') saldo += parseFloat(mov.valor) || 0;
        if (mov.credito_debito === 'D') saldo -= parseFloat(mov.valor) || 0;
    });

    return { saldo, movimentos };
}

module.exports.index = async function (req, res) {
    try {
        console.log('Endpoint /contas_movimento chamado com query params:', req.query);
        
        // Verifica se é uma consulta conciliada
        const tipoConsulta = req.query.tipo_consulta || 'normal';
        
        // Configuração inicial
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
        const where = {};

        // Filtro por filial
        if (req.query.filial && req.query.filial !== "") {
            where.filial = req.query.filial;
        }
        
        // Filtros adicionais
        if (req.query.tipo_conta && req.query.tipo_conta !== "") {
            where.tipo_conta = req.query.tipo_conta;
        }
        if (req.query.ativa && req.query.ativa !== "") {
            where.ativa = req.query.ativa;
        }

        // Filtro por texto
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

        // Obter a contagem total ANTES de buscar os dados
        const contas_movimento_count = await contasMovimento.count({ where });

        // Agora buscar os dados com paginação
        const contas_movimento = await contasMovimento.findAll(queryOptions);

        // Processamento dos movimentos
        const contasCompleto = await Promise.all(
            contas_movimento.map(async (conta) => {
                const contaJson = conta.toJSON();

                // Obtém saldo anterior considerando conciliação
                const { saldo: saldoAnterior } = await getSaldoAnterior(
                    conta.codigo, 
                    req.query.data_inicial,
                    tipoConsulta
                );

                // Configura os filtros básicos
                const filtroMovimentos = {
                    conta: conta.codigo,
                    data_mvto: {
                        [Op.between]: [
                            new Date(req.query.data_inicial || "1970-01-01"),
                            new Date(req.query.data_final || new Date())
                        ]
                    }
                };

                // Adiciona filtro de conciliação se necessário
                if (tipoConsulta === 'conciliado') {
                    filtroMovimentos.data_conciliacao = {
                        [Op.not]: null,
                        [Op.between]: [
                            new Date(req.query.data_inicial || "1970-01-01"),
                            new Date(req.query.data_final || new Date())
                        ]
                    };
                }

                // Busca movimentos do período filtrado
                const movimentosPeriodo = await mvConta.findAll({
                    where: filtroMovimentos,
                    order: [['data_mvto', 'ASC']]
                });

                // Calcula entradas e saídas do período
                let totalEntradas = 0;
                let totalSaidas = 0;

                movimentosPeriodo.forEach((mov) => {
                    if (mov.credito_debito === "C") {
                        totalEntradas += parseFloat(mov.valor) || 0;
                    } else if (mov.credito_debito === "D") {
                        totalSaidas += parseFloat(mov.valor) || 0;
                    }
                });

                // Calcula saldo atual (saldo anterior + entradas - saídas)
                const saldoAtual = saldoAnterior + totalEntradas - totalSaidas;

                // Prepara os dados de retorno
                contaJson.movimentos = {
                    entradas: totalEntradas,
                    saidas: totalSaidas,
                    saldo: saldoAtual,
                    saldo_anterior: saldoAnterior,
                };

                // Adiciona o saldo específico para o tipo de consulta
                if (tipoConsulta === 'conciliado') {
                    contaJson.saldo_conciliado = saldoAtual;
                } else {
                    contaJson.saldo_sistema = saldoAtual;
                }

                return contaJson;
            })
        );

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