const Op = require("sequelize").Op;
const contasMovimento = require("../../models/financeiro/contas_movimento");
const mvConta = require("../../models/financeiro/mv_conta");
const helper = require("../../utils/helper.util");
const Filial = require("../../models/parametro/empresa");
const Banco = require("../../models/financeiro/banco");
const { Sequelize } = require("sequelize");
const auditoria = require("../../utils/auditoria");
const bancoEmpresa = require('../../utils/banco_empresa');

// Permissões (Parâmetros > Colaboradores > Permissões de Acesso > Aba Financeiro > Cadastros > 122 - Contas movimento).
// Habilitar o Open Finance usa a mesma permissão de Alterar.
const PERMISSAO_NOVO = "122.02";
const PERMISSAO_ALTERAR = "122.03";
const PERMISSAO_EXCLUIR = "122.04";
const CAMINHO_PERMISSAO = "Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 122 - Contas movimento";

function semPermissao(res, acao, funcao) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`,
    });
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
    tabela: "ct_mvto",
    entidade: "Conta movimento",
    rotulos: {
        filial: "Empresa", nome: "Descrição", banco: "Banco", agencia: "Agência", conta: "Conta", titular: "Titular",
        tipo_conta: "Tipo de conta", id_interna: "ID interna", ativa: "Situação", impressora: "Impressora",
        sexto_oitavo: "Espaçamento 1/6 ou 1/8", condensado: "Condensado", negrito: "Negrito",
        open_finance: "Open Finance", openfinance_id: "ID Open Finance",
        fornecedor_conciliadora_id: "Fornecedor da taxa (Conciliadora)", plano_financeiro_conciliadora_id: "Plano financeiro da taxa (Conciliadora)",
        centro_custo_conciliadora_id: "Centro de custo da taxa (Conciliadora)", tipo_pagamento_conciliadora_id: "Tipo de pagamento da taxa (Conciliadora)",
        plano_antecipacao_conciliadora_id: "Plano financeiro da antecipação (Conciliadora)", centro_antecipacao_conciliadora_id: "Centro de custo da antecipação (Conciliadora)",
    },
    // Saldos são recalculados pelos movimentos; o hash é técnico
    ignorar: ["saldo_sistema", "saldo_conciliado", "openfinance_hash"],
};
const paraLog = (c) => {
    if (!c) return c;
    const dados = { ...(typeof c.get === "function" ? c.get({ plain: true }) : c) };
    // Open Finance é booleano no model: no log aparece como Sim/Não (e "Não" não conta na inclusão)
    if (typeof dados.open_finance === "boolean") dados.open_finance = dados.open_finance ? "S" : "N";
    return dados;
};

// Campos que a tela grava. Saldos, impressão e Open Finance não vêm do formulário: na inclusão valem
// os padrões do banco (os mesmos do SAX desktop) e na alteração ficam como estão.
const TIPOS_CONTA = { B: "Bancária", C: "Caixa", F: "Financeiro", T: "Transição" };
const TAMANHOS = { nome: 50, agencia: 10, conta: 20, titular: 100 };

const textoCampo = (v) => (v === undefined || v === null ? "" : String(v).trim());

// Monta e confere os dados da conta (inclusão: atual = null). Devolve { dados, problemas }.
async function montarDados(corpo, atual) {
    const b = corpo || {};
    const valor = (campo) => (b[campo] !== undefined ? b[campo] : atual ? atual[campo] : undefined);
    const problemas = [];

    const dados = {
        filial: helper.verificarDecodificarPk(valor("filial")),
        nome: textoCampo(valor("nome")),
        tipo_conta: textoCampo(valor("tipo_conta")).toUpperCase(),
        banco: textoCampo(valor("banco")).toUpperCase(),
        agencia: textoCampo(valor("agencia")),
        conta: textoCampo(valor("conta")),
        titular: textoCampo(valor("titular")),
    };
    const ativa = b.ativa !== undefined ? b.ativa : b.ativo !== undefined ? b.ativo : atual ? atual.ativa : "S";
    dados.ativa = ativa === "N" || ativa === false || ativa === 0 ? "N" : "S";

    if (!dados.nome) problemas.push("Descrição é obrigatória");
    if (!TIPOS_CONTA[dados.tipo_conta]) problemas.push("Tipo de conta inválido (use Bancária, Caixa, Financeiro ou Transição)");
    for (const [campo, max] of Object.entries(TAMANHOS)) {
        const rotulo = LOG.rotulos[campo];
        if (dados[campo].length > max) problemas.push(`${rotulo} aceita no máximo ${max} caracteres`);
    }

    if (!dados.filial || !/^\d+$/.test(String(dados.filial))) {
        problemas.push("Empresa / Filial é obrigatória");
    } else if (!(await Filial.findOne({ where: { codigo: dados.filial }, attributes: ["codigo"] }))) {
        problemas.push(`Empresa / Filial ${dados.filial} não encontrada`);
    }

    // Sem banco o SAX grava '000-0'
    if (!dados.banco || dados.banco === "000-0") {
        dados.banco = "000-0";
        if (dados.tipo_conta === "B") problemas.push("Banco é obrigatório para contas bancárias");
    } else if (!(await Banco.findOne({ where: { codigo: dados.banco }, attributes: ["codigo"] }))) {
        problemas.push(`Banco ${dados.banco} não encontrado`);
    }

    const conciliadora = await montarConciliadora(b, problemas);

    return { dados, conciliadora, problemas };
}

// Conciliadora: contas da baixa dos cartões (taxa e antecipação). O desktop grava 0 para "sem vínculo".
// Lidos e gravados por SQL (não estão no model): bases com o SAX desktop antigo não têm essas colunas.
const CONCILIADORA = {
    fornecedor_conciliadora_id: { coluna: "FORNECEDOR_CONCILIADORA_ID", rotulo: "Fornecedor da taxa", tabela: () => `${bancoEmpresa.prefixo()}_publico.cad_forn`, nome: "COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)" },
    plano_financeiro_conciliadora_id: { coluna: "PLANO_FINANCEIR_CONCILIADORA_ID", rotulo: "Plano financeiro da taxa", tabela: () => `${bancoEmpresa.prefixo()}_principal.plano_financeiro`, nome: "NOME" },
    centro_custo_conciliadora_id: { coluna: "CENTRO_CUSTO_CONCILIADORA_ID", rotulo: "Centro de custo da taxa", tabela: () => `${bancoEmpresa.prefixo()}_principal.centro_custo`, nome: "NOME" },
    tipo_pagamento_conciliadora_id: { coluna: "TIPO_PAGAMENTO_CONCILIADORA_ID", rotulo: "Tipo de pagamento da taxa", tabela: () => `${bancoEmpresa.prefixo()}_financeiro.tip_rece`, nome: "NOME" },
    plano_antecipacao_conciliadora_id: { coluna: "PLANO_ANTECIPA_CONCILIADORA_ID", rotulo: "Plano financeiro da antecipação", tabela: () => `${bancoEmpresa.prefixo()}_principal.plano_financeiro`, nome: "NOME" },
    centro_antecipacao_conciliadora_id: { coluna: "CENTRO_ANTECIPA_CONCILIADORA_ID", rotulo: "Centro de custo da antecipação", tabela: () => `${bancoEmpresa.prefixo()}_principal.centro_custo`, nome: "NOME" },
};

async function nomeVinculado(campo, codigo) {
    const [linha] = await contasMovimento.sequelize.query(
        `SELECT ${CONCILIADORA[campo].nome} AS nome FROM ${CONCILIADORA[campo].tabela()} WHERE CODIGO = :codigo LIMIT 1`,
        { type: Sequelize.QueryTypes.SELECT, replacements: { codigo } });
    return linha ? String(linha.nome ?? "").trim() : null;
}

const colunasCache = bancoEmpresa.porEmpresa(() => ({}));
/** Colunas existentes da tabela do banco financeiro (as da Conciliadora faltam em bases antigas). */
async function colunasDe(tabela) {
    const cache = colunasCache();
    if (!cache[tabela]) {
        const linhas = await contasMovimento.sequelize.query(
            "SELECT COLUMN_NAME AS nome FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela",
            { type: Sequelize.QueryTypes.SELECT, replacements: { banco: `${bancoEmpresa.prefixo()}_financeiro`, tabela } });
        cache[tabela] = new Set(linhas.map((l) => l.nome.toUpperCase()));
    }
    return cache[tabela];
}
const temConciliadoraNaConta = async () => (await colunasDe("ct_mvto")).has("PLANO_ANTECIPA_CONCILIADORA_ID");
const SEM_COLUNAS = "Esta base ainda não tem os campos da Conciliadora (atualize o SAX desktop)";

/** Vínculos da Conciliadora gravados na conta ({} se a base não tem as colunas). */
async function lerConciliadora(codigo) {
    if (!(await temConciliadoraNaConta())) return {};
    const [linha] = await contasMovimento.sequelize.query(
        `SELECT ${Object.entries(CONCILIADORA).map(([campo, d]) => `IFNULL(${d.coluna}, 0) AS ${campo}`).join(", ")}
           FROM ${bancoEmpresa.prefixo()}_financeiro.ct_mvto WHERE CODIGO = :codigo`,
        { type: Sequelize.QueryTypes.SELECT, replacements: { codigo } });
    return linha ? Object.fromEntries(Object.entries(linha).map(([k, v]) => [k, Number(v) || 0])) : {};
}

async function gravarConciliadora(codigo, valores) {
    const campos = Object.keys(valores);
    if (!campos.length) return;
    await contasMovimento.sequelize.query(
        `UPDATE ${bancoEmpresa.prefixo()}_financeiro.ct_mvto SET ${campos.map((c) => `${CONCILIADORA[c].coluna} = :${c}`).join(", ")} WHERE CODIGO = :codigo`,
        { replacements: { ...valores, codigo } });
}

// Só os campos enviados são gravados (o desktop e outras telas não mandam esses campos)
async function montarConciliadora(corpo, problemas) {
    const dados = {};
    const enviados = Object.keys(CONCILIADORA).filter((c) => corpo[c] !== undefined);
    if (!enviados.length) return dados;
    if (!(await temConciliadoraNaConta())) {
        if (enviados.some((c) => !["", "0", "null"].includes(String(corpo[c] ?? "").trim()))) problemas.push(SEM_COLUNAS);
        return dados;
    }
    for (const campo of enviados) {
        const def = CONCILIADORA[campo];
        const texto = String(corpo[campo] ?? "").trim();
        if (texto === "" || texto === "0") {
            dados[campo] = 0;
        } else if (!/^\d+$/.test(texto)) {
            problemas.push(`${def.rotulo}: código inválido`);
        } else if ((await nomeVinculado(campo, Number(texto))) === null) {
            problemas.push(`${def.rotulo} ${texto} não encontrado`);
        } else {
            dados[campo] = Number(texto);
        }
    }
    return dados;
}

/** "código - nome" dos vínculos da Conciliadora, no formato que a tela usa. */
async function descricoesConciliadora(conta) {
    const descricoes = {};
    for (const campo of Object.keys(CONCILIADORA)) {
        const codigo = Number(conta[campo]) || 0;
        if (codigo > 0) {
            const nome = await nomeVinculado(campo, codigo);
            descricoes[campo] = `${codigo} - ${nome === null ? "(não encontrado)" : nome || "(sem nome)"}`;
        }
    }
    return descricoes;
}

const camposInvalidos = (res, problemas) =>
    res.status(422).json({ message: `Revise os campos: ${problemas.join("; ")}.`, campos: problemas });

async function getSaldosAgrupados(contasIds, dataInicial, tipoContaNin) {
    if (!dataInicial || !contasIds.length) {
        return {};
    }

    const dataAnterior = new Date(dataInicial);
    dataAnterior.setDate(dataAnterior.getDate() - 1);
    const dataAnteriorStr = dataAnterior.toISOString().split('T')[0];

    const whereContas = {
        codigo: contasIds,
        ativa: 'S'
    };

    if (tipoContaNin) {
        if (typeof tipoContaNin === 'string') {
            tipoContaNin = tipoContaNin.split(',');
        }
        whereContas.tipo_conta = { [Op.notIn]: tipoContaNin };
    }

    const contasValidas = await contasMovimento.findAll({
        attributes: ['codigo'],
        where: whereContas,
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
            [Sequelize.literal(`SUM(if(mv_conta.credito_debito = "C", round(mv_conta.valor, 2), 0))`), 'total_creditos'],
            [Sequelize.literal(`SUM(if(mv_conta.credito_debito = "D", round(mv_conta.valor, 2), 0))`), 'total_debitos']
        ],
        where: {
            conta: contasIdsFiltradas,
            codigo: { [Op.ne]: 0 },
            conciliado: 'S',
            data_conciliacao: {
                [Op.lt]: dataAnteriorStr,
                [Op.ne]: null,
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

async function getMovimentosPeriodo(contasIds, dataInicial, dataFinal, tipoContaNin) {
    if (!contasIds.length) return {};

    const whereContas = {
        codigo: contasIds,
        ativa: 'S'
    };

    if (tipoContaNin) {
        if (typeof tipoContaNin === 'string') {
            tipoContaNin = tipoContaNin.split(',');
        }
        whereContas.tipo_conta = { [Op.notIn]: tipoContaNin };
    }

    const contasValidas = await contasMovimento.findAll({
        attributes: ['codigo'],
        where: whereContas,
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
            [Sequelize.literal(`SUM(CASE WHEN credito_debito = 'C' AND data_conciliacao IS NOT NULL AND data_conciliacao != '0000-00-00' AND data_conciliacao != '1899-12-30' THEN valor ELSE 0 END)`), 'entradas'],
            [Sequelize.literal(`SUM(CASE WHEN credito_debito = 'D' AND data_conciliacao IS NOT NULL AND data_conciliacao != '0000-00-00' AND data_conciliacao != '1899-12-30' THEN valor ELSE 0 END)`), 'saidas']
        ],
        where: {
            conta: contasIdsFiltradas,
            conciliado: { [Op.ne]: null },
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
            const reqOrdem = JSON.parse(req.query.ordem);
            if (reqOrdem[0].campo) campo = reqOrdem[0].campo;
            if (reqOrdem[0].ordem) ordem = reqOrdem[0].ordem;
        }

        // Construção do where dinamicamente
        const where = {};

        if (req.query.filial && req.query.filial !== "") {
            where.filial = req.query.filial;
        } else if (req.supervisor === 'N') {
            const UsuarioFilial = require("../../models/vendas/usuario_filial");
            const filiaisPermitidas = await UsuarioFilial.findAll({
                where: { id_usuario: req.userId },
                attributes: ['id_filial']
            });
            const idsFiliais = filiaisPermitidas.map(f => f.id_filial);
            where.filial = { [Op.in]: idsFiliais.length > 0 ? idsFiliais : [-1] };
        }

        if (req.query.ativa && req.query.ativa !== "") {
            where.ativa = req.query.ativa;
        }

        if (typeof req.query.open_finance !== "undefined" && req.query.open_finance !== "") {
            const ofVal = req.query.open_finance;
            where.open_finance = (ofVal === 'true' || ofVal === '1' || ofVal === 1 || ofVal === true);
        }

        if (req.query.tipo_conta && req.query.tipo_conta !== "") {
            let tiposConta = req.query.tipo_conta;
            // Se for string, pode ser single value ou múltiplos separados por vírgula
            if (typeof tiposConta === 'string') {
                tiposConta = tiposConta.split(',');
            }
            
            if (tiposConta.length === 1) {
                where.tipo_conta = tiposConta[0];
            } else {
                where.tipo_conta = { [Op.in]: tiposConta };
            }
        }

        // Interpretação do parâmetro tipo_conta__nin
        if (req.query.tipo_conta__nin) {
            let tipoContaNin = req.query.tipo_conta__nin;
            // Garantir que tipoContaNin seja um array
            if (typeof tipoContaNin === 'string') {
                tipoContaNin = tipoContaNin.split(',');
            }
            where.tipo_conta = { [Op.notIn]: tipoContaNin };
        }

        if (typeof req.query.texto !== "undefined" && req.query.texto !== "") {
            let txt = req.query.texto;
            if (['"', ",", ".", "+", "-", "*"].includes(txt.substring(txt.length - 1))) {
                where.codigo = helper.verificarDecodificarPk(txt.substring(0, txt.length - 1));
            } else {
                // buscaTexto devolve uma lista de condições (cada palavra em descrição ou titular)
                where[Op.and] = helper.buscaTexto(txt, ["nome", "titular"]);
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
        const [contasMovimentoCount, contas] = await Promise.all([
            contasMovimento.count({ where }),
            contasMovimento.findAll(queryOptions)
        ]);

        const contasIds = contas.map(conta => conta.codigo);

        // Obter todos os dados em consultas paralelas agrupadas
        const [saldosAnteriores, movimentosPeriodo] = await Promise.all([
            getSaldosAgrupados(contasIds, req.query.data_inicial, req.query.tipo_conta__nin),
            getMovimentosPeriodo(contasIds, req.query.data_inicial, req.query.data_final, req.query.tipo_conta__nin)
        ]);

        // Montar resposta
        const contasCompleto = contas.map(conta => {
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
            total: contasMovimentoCount,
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

        // Obtém saldo anterior usando a função existente getSaldosAgrupados
        const dataAtual = new Date();
        const dataAtualStr = dataAtual.toISOString().split('T')[0];
        
        // Chama a função getSaldosAgrupados que já existe
        const saldosAnteriores = await getSaldosAgrupados(
            [conta.codigo], 
            dataAtualStr, 
            null
        );
        
        const saldoAnterior = saldosAnteriores[conta.codigo]?.saldo || 0;

        // Resto do código permanece igual...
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

        let filial = null;
        if (conta.filial) {
        filial = await Filial.findOne({ where: { codigo: conta.filial } });
        }

        let banco = null
        if (conta.banco) {
            banco = await Banco.findOne({ where: { codigo: conta.banco }});
        }

        const conciliadoraDaConta = await lerConciliadora(conta.codigo);

        // Calcula saldo atual
        const saldoAtual = saldoAnterior + totalEntradas - totalSaidas;

        const contaCompleta = {
            ...conta.toJSON(),
            filial: filial ? filial.toJSON() : null,
            banco: banco ? banco.toJSON() : null,
            ...conciliadoraDaConta,
            conciliadora_descricoes: await descricoesConciliadora(conciliadoraDaConta),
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
    if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, "cadastrar contas movimento", "Novo (122.02)");

    try {
        const { dados, conciliadora, problemas } = await montarDados(req.body, null);
        if (problemas.length) return camposInvalidos(res, problemas);
        const contas_movimento = await contasMovimento.create(dados);
        await gravarConciliadora(contas_movimento.get("codigo"), conciliadora);
        await auditoria.registrar(req, { ...LOG, registroId: contas_movimento.get("codigo"), acao: "I", depois: { ...paraLog(contas_movimento), ...Object.fromEntries(Object.entries(conciliadora).map(([k, x]) => [k, x || ""])) }, descricao: contas_movimento.nome });
        res.json(contas_movimento);
    } catch (erro) {
        console.log(erro);
        res.status(500).send({ message: "Erro ao cadastrar a conta movimento.", erro: erro.message || erro });
    }
};

module.exports.update = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, "alterar contas movimento", "Alterar (122.03)");

    const id = req.params.id;
    try {
        const foundItem = await contasMovimento.findOne({
            where: { codigo: helper.verificarDecodificarPk(id) },
        });
        if (!foundItem) {
            return res.status(404).send({ message: `Contas Movimento ${id} não encontrado.` });
        }

        const { dados, conciliadora, problemas } = await montarDados(req.body, foundItem.get({ plain: true }));
        if (problemas.length) return camposInvalidos(res, problemas);

        const conciliadoraAntes = await lerConciliadora(foundItem.get("codigo"));
        // No log, 0 ("sem vínculo" do desktop) aparece vazio
        const semZero = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x || ""]));
        const antes = { ...paraLog(foundItem), ...semZero(conciliadoraAntes) };
        await foundItem.update(dados);
        await gravarConciliadora(foundItem.get("codigo"), conciliadora);
        const depois = { ...paraLog(foundItem), ...semZero({ ...conciliadoraAntes, ...conciliadora }) };
        await auditoria.registrar(req, { ...LOG, registroId: foundItem.get("codigo"), acao: "A", antes, depois, descricao: foundItem.nome });
        res.send({ message: `Contas Movimento ${id} atualizado.` });
    } catch (err) {
        console.log(err);
        res.status(500).send({ message: "Erro na atualização do Contas Movimento " + id });
    }
};

module.exports.delete = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, "excluir contas movimento", "Excluir (122.04)");

    const id = req.params.id;
    const list_ids = id.split(",").map((value) => helper.verificarDecodificarPk(value));

    try {
        // Conta com movimentos não pode ser excluída: o caminho é inativar
        const comMovimento = await mvConta.findAll({
            attributes: ["conta", [Sequelize.fn("COUNT", Sequelize.col("conta")), "qtd"]],
            where: { conta: { [Op.in]: list_ids } },
            group: ["conta"],
            raw: true,
        });
        if (comMovimento.length) {
            const lista = comMovimento.map((m) => `conta ${m.conta} (${m.qtd} movimento${Number(m.qtd) === 1 ? "" : "s"})`).join(", ");
            return res.status(409).json({ message: `Conta movimento com movimentos não pode ser excluída; inative-a. ${lista}` });
        }

        const excluidas = await contasMovimento.findAll({ where: { codigo: { [Op.in]: list_ids } } });
        const num = await contasMovimento.destroy({ where: { codigo: { [Op.in]: list_ids } } });
        for (const antes of excluidas) {
            await auditoria.registrar(req, { ...LOG, registroId: antes.get("codigo"), acao: "E", antes: paraLog(antes), descricao: antes.nome });
        }
        if (num > 0) return res.send({ message: `Contas Movimento(s) ${id} removido(s).` });
        res.status(404).send({ message: `Contas Movimento(s) ${id} não encontrado(s)!` });
    } catch (err) {
        // Conta usada em tipos de recebimento, depósitos, cartões etc. (chave estrangeira do banco)
        if (err && err.name === "SequelizeForeignKeyConstraintError") {
            return res.status(409).json({ message: "Conta movimento em uso (tipos de recebimento, depósitos, cartões ou antecipações) não pode ser excluída; inative-a." });
        }
        console.log(err);
        res.status(500).send({ message: "Erro na remoção do(s) Contas Movimento(s) " + id });
    }
};

// URL de Homologação da TecnoSpeed:
const BASE_URL_OPENFINANCE = 'https://staging.pagamentobancario.com.br/api/v1';

// URL de Produção da TecnoSpeed (comentado para homologação):
// const BASE_URL_OPENFINANCE = 'https://api.pagamentobancario.com.br/api/v1';

module.exports.openFinance = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, "habilitar o Open Finance em contas movimento", "Alterar (122.03)");

    try {
        const id = helper.verificarDecodificarPk(req.params.id);

        // Busca a conta de movimento
        const conta = await contasMovimento.findOne({ where: { codigo: id } });
        if (!conta) {
            return res.status(404).json({ message: `Conta movimento ${id} não encontrada!` });
        }

        // Só pode ativar e cadastrar no Open Finance contas do tipo B
        if (conta.tipo_conta !== 'B') {
            return res.status(400).json({
                message: "Apenas contas de movimento do tipo Bancária (B) podem ser habilitadas no Open Finance."
            });
        }

        // Não permitir cadastrar conta que já esteja com open_finance = true
        if (conta.open_finance === true || conta.open_finance === 1 || conta.open_finance === '1') {
            return res.status(400).json({
                message: "Esta conta já está Habilitada no Open Finance"
            });
        }

        // Busca a empresa/filial vinculada à conta
        const empresa = await Filial.findOne({ where: { codigo: conta.filial } });
        if (!empresa) {
            return res.status(404).json({ message: `Empresa da filial ${conta.filial} não encontrada!` });
        }

        // Tratamento dos dados para envio ao Open Finance
        const cnpjLimpo = String(empresa.cnpj || '').replace(/\D/g, '');
        const cepLimpo = String(empresa.cep || '').replace(/\D/g, '');

        const headers = {
            'cnpjsh': '15551588000149',
            'tokensh': 'd0a7c35f9d7092c10da23f05c32bb36f',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36 Edg/155.0.0.0',
            'Accept': 'application/json, text/plain, */*',
            'Content-Type': 'application/json'
        };

        // Dados do Pagador (Payer)
        const payerPayload = {
            name: empresa.razao_social,
            cpfCnpj: cnpjLimpo,
            neighborhood: empresa.endereco || empresa.bairro || '',
            addressNumber: String(empresa.numero || ''),
            zipcode: cepLimpo,
            state: empresa.estado || '',
            city: empresa.cidade || '',
            statementActived: true
        };

        // Envio do cadastro de Pagador
        try {
            const payerPostResponse = await fetch(`${BASE_URL_OPENFINANCE}/payer`, {
                method: 'POST',
                headers: headers,
                body: JSON.stringify(payerPayload)
            });

            // Se o pagador já existe ou requer ativação via PUT
            if (!payerPostResponse.ok) {
                const putHeaders = {
                    ...headers,
                    'payercpfcnpj': cnpjLimpo
                };

                await fetch(`${BASE_URL_OPENFINANCE}/payer`, {
                    method: 'PUT',
                    headers: putHeaders,
                    body: JSON.stringify({ statementActived: true })
                });
            }
        } catch (errPayer) {
            console.error("Erro na comunicação com o Pagador Open Finance:", errPayer);
        }

        // Tratamento dos dados da Conta
        const bancoStr = String(conta.banco || '').trim();
        const partesBanco = bancoStr.split('-');
        let bankCode = partesBanco[0] ? partesBanco[0].trim() : '';
        if (bankCode && bankCode.length < 3) {
            bankCode = bankCode.padStart(3, '0');
        }
        const agencyDigit = partesBanco[1] ? partesBanco[1].trim() : '';
        const agency = String(conta.agencia || '').trim();

        const contaStr = String(conta.conta || '').trim();
        const partesConta = contaStr.split('-');
        const accountNumber = partesConta[0] ? partesConta[0].trim() : '';
        const accountNumberDigit = partesConta[1] ? partesConta[1].trim() : '';

        const accountHeaders = {
            ...headers,
            'payercpfcnpj': cnpjLimpo
        };

        const accountData = {
            bankCode: bankCode,
            agency: agency,
            accountNumber: accountNumber,
            convenioNumber: "22",
            remessaSequential: 0,
            statementActived: true
        };

        if (agencyDigit) {
            accountData.agencyDigit = agencyDigit;
        }
        if (accountNumberDigit) {
            accountData.accountNumberDigit = accountNumberDigit;
            accountData.accountDac = accountNumberDigit;
        }

        const accountPayload = [accountData];

        // Envio do cadastro da Conta (Account)
        const accountResponse = await fetch(`${BASE_URL_OPENFINANCE}/account`, {
            method: 'POST',
            headers: accountHeaders,
            body: JSON.stringify(accountPayload)
        });

        let accountResult = null;
        const textResult = await accountResponse.text();
        try {
            accountResult = JSON.parse(textResult);
        } catch (e) {
            accountResult = null;
        }

        if (!accountResponse.ok) {
            let errorMsg = "Erro ao cadastrar conta no Open Finance";
            if (accountResult && Array.isArray(accountResult.errors) && accountResult.errors.length > 0) {
                errorMsg = accountResult.errors.map(e => e.message).join("; ");
            } else if (accountResult && (accountResult.message || accountResult.error)) {
                errorMsg = accountResult.message || accountResult.error;
            } else if (accountResponse.status === 403) {
                errorMsg = "Acesso negado pelo servidor da TecnoSpeed (HTTP 403 Forbidden). O IP de saída deste ambiente precisa estar liberado na whitelist da TecnoSpeed ou verifique as credenciais da Software House.";
            } else if (textResult && !textResult.trim().startsWith('<')) {
                errorMsg = textResult;
            }

            return res.status(accountResponse.status || 400).json({
                message: errorMsg,
                details: accountResult || { status: accountResponse.status, statusText: accountResponse.statusText }
            });
        }

        // Extração do link do Open Finance e identificadores
        let openfinanceLink = "";
        let accountHash = "";
        let openfinanceId = "";
        if (accountResult && Array.isArray(accountResult.accounts) && accountResult.accounts.length > 0) {
            const acc = accountResult.accounts[0];
            openfinanceLink = acc.openfinanceLink || "";
            accountHash = acc.accountHash || "";
            openfinanceId = acc.openfinanceId || "";
        } else if (accountResult && accountResult.openfinanceLink) {
            openfinanceLink = accountResult.openfinanceLink;
            accountHash = accountResult.accountHash || "";
            openfinanceId = accountResult.openfinanceId || "";
        }

        // Se o accountHash foi gerado, persiste na conta
        if (accountHash) {
            try {
                await contasMovimento.update(
                    { openfinance_hash: accountHash },
                    { where: { codigo: id } }
                );
            } catch (eHash) {
                console.error("Erro ao registrar openfinance_hash na conta:", eHash);
            }
        }

        // Retorna o link do Open Finance gerado e o accountHash para validação posterior
        return res.json({
            success: true,
            openfinanceLink: openfinanceLink,
            accountHash: accountHash,
            openfinanceId: openfinanceId,
            account: accountResult.accounts ? accountResult.accounts[0] : null,
            message: "Conta registrada no Open Finance. Prossiga com a conexão no conector."
        });

    } catch (error) {
        console.error("Erro interno ao habilitar Open Finance:", error);
        return res.status(500).json({
            message: "Erro interno no servidor ao processar o Open Finance",
            error: error.message
        });
    }
};

module.exports.confirmarOpenFinance = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, "habilitar o Open Finance em contas movimento", "Alterar (122.03)");

    try {
        const id = helper.verificarDecodificarPk(req.params.id);
        const { accountHash, openfinanceId: openfinanceIdBody } = req.body || {};

        let openfinanceIdFinal = openfinanceIdBody || null;
        let accountHashFinal = accountHash || null;

        // Se accountHash não veio no payload, busca na conta previamente gravada
        if (!accountHashFinal) {
            const contaExistente = await contasMovimento.findOne({ where: { codigo: id } });
            if (contaExistente && contaExistente.openfinance_hash) {
                accountHashFinal = contaExistente.openfinance_hash;
            }
        }

        // Se ainda não temos o openfinanceId recebido via payload/evento, consulta a TecnoSpeed via GET /account/:accountHash
        if (!openfinanceIdFinal && accountHashFinal) {
            const conta = await contasMovimento.findOne({ where: { codigo: id } });
            if (!conta) {
                return res.status(404).json({ message: `Conta movimento ${id} não encontrada!` });
            }

            const empresa = await Filial.findOne({ where: { codigo: conta.filial } });
            const cnpjLimpo = empresa ? String(empresa.cnpj || '').replace(/\D/g, '') : '';

            const headers = {
                'cnpjsh': '15.551.588/0001-49',
                'tokensh': 'd0a7c35f9d7092c10da23f05c32bb36f',
                'payercpfcnpj': cnpjLimpo,
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36 Edg/155.0.0.0',
                'Accept': 'application/json, text/plain, */*'
            };

            try {
                const getAccountResponse = await fetch(`${BASE_URL_OPENFINANCE}/account/${accountHashFinal}`, {
                    method: 'GET',
                    headers: headers
                });

                if (getAccountResponse.ok) {
                    const getData = await getAccountResponse.json();
                    const accObj = getData.accounts || getData;
                    if (accObj) {
                        openfinanceIdFinal = accObj.openfinanceId || accObj.openFinanceId || null;
                        if (!accountHashFinal && accObj.accountHash) {
                            accountHashFinal = accObj.accountHash;
                        }
                    }
                }
            } catch (errGet) {
                console.error("Erro ao consultar conta na TecnoSpeed:", errGet);
            }
        }

        // Só pode mudar o campo OPEN_FINANCE = true se a habilitação for concluída e retornar openfinanceId
        if (!openfinanceIdFinal) {
            return res.status(400).json({
                success: false,
                message: "A habilitação do Open Finance não foi concluída. Necessário realizar todos os passos para habilitação."
            });
        }

        // Atualiza a conta definindo OPEN_FINANCE = true, OPENFINANCE_HASH e OPENFINANCE_ID
        const dadosAtualizacao = {
            open_finance: true,
            openfinance_id: openfinanceIdFinal
        };

        if (accountHashFinal) {
            dadosAtualizacao.openfinance_hash = accountHashFinal;
        }

        const contaAntes = await contasMovimento.findOne({ where: { codigo: id } });
        const antes = paraLog(contaAntes);

        await contasMovimento.update(
            dadosAtualizacao,
            { where: { codigo: id } }
        );

        if (contaAntes) {
            await contaAntes.reload();
            await auditoria.registrar(req, { ...LOG, registroId: contaAntes.get("codigo"), acao: "A", antes, depois: paraLog(contaAntes), descricao: contaAntes.nome });
        }

        return res.json({
            success: true,
            openfinanceId: openfinanceIdFinal,
            accountHash: accountHashFinal,
            message: "Conta habilitada no Open Finance com sucesso!"
        });

    } catch (error) {
        console.error("Erro ao confirmar Open Finance:", error);
        return res.status(500).json({
            message: "Erro interno no servidor ao confirmar o Open Finance",
            error: error.message
        });
    }
};
// Cartões da conta (ct_cartao) com os dados da Conciliadora: integrar, produto e meio de captura.
// Por SQL (não estão no model de cartões): bases com o SAX desktop antigo não têm essas colunas.
const LOG_CARTAO = {
    tabela: "ct_cartao",
    entidade: "Cartão da conta movimento",
    rotulos: { integrar_conciliadora: "Integrar com a Conciliadora", produto_conciliadora_id: "Produto (Conciliadora)", meio_captura_conciliadora_id: "Meio de captura (Conciliadora)" },
};
const temConciliadoraNoCartao = async () => (await colunasDe("ct_cartao")).has("MEIO_CAPTURA_CONCILIADORA_ID");
const dadosCartao = (c) => ({
    integrar_conciliadora: c.integrar_conciliadora === "S" ? "S" : "N",
    produto_conciliadora_id: String(c.produto_conciliadora_id ?? "").trim(),
    meio_captura_conciliadora_id: String(c.meio_captura_conciliadora_id ?? "").trim(),
});

async function cartoesDaConta(conta) {
    const comConciliadora = await temConciliadoraNoCartao();
    const linhas = await contasMovimento.sequelize.query(`
        SELECT CODIGO AS codigo, CONTA AS conta, CARTAO AS cartao, TRIM(NOME) AS nome, TIPO_CAR AS tipo_car, TIPO_FIN AS tipo_fin,
               IFNULL(ATIVO, 'S') AS ativo, JUROS AS juros
               ${comConciliadora ? `, INTEGRAR_CONCILIADORA AS integrar_conciliadora, PRODUTO_CONCILIADORA_ID AS produto_conciliadora_id,
               MEIO_CAPTURA_CONCILIADORA_ID AS meio_captura_conciliadora_id` : ""}
          FROM ${bancoEmpresa.prefixo()}_financeiro.ct_cartao
         WHERE CONTA = :conta
         ORDER BY NOME`, { type: Sequelize.QueryTypes.SELECT, replacements: { conta } });
    return { comConciliadora, cartoes: linhas.map((c) => ({ ...c, ...dadosCartao(c) })) };
}

// GET /contas_movimento/:id/cartoes
module.exports.cartoes = async function (req, res) {
    try {
        const { comConciliadora, cartoes } = await cartoesDaConta(helper.verificarDecodificarPk(req.params.id));
        res.json({ total: cartoes.length, conciliadora_disponivel: comConciliadora, data: cartoes });
    } catch (erro) {
        console.error("Erro ao buscar os cartões da conta movimento:", erro);
        res.status(500).json({ message: "Erro ao buscar os cartões da conta movimento." });
    }
};

// PUT /contas_movimento/:id/cartoes { cartoes: [{ codigo, integrar_conciliadora, produto_conciliadora_id, meio_captura_conciliadora_id }] }
module.exports.salvarCartoes = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, "alterar contas movimento", "Alterar (122.03)");
    try {
        const conta = helper.verificarDecodificarPk(req.params.id);
        const lista = Array.isArray((req.body || {}).cartoes) ? req.body.cartoes : [];
        const { comConciliadora, cartoes } = await cartoesDaConta(conta);
        if (!comConciliadora) return camposInvalidos(res, [SEM_COLUNAS]);
        const porCodigo = new Map(cartoes.map((c) => [String(c.codigo), c]));

        const problemas = [];
        const mudancas = [];
        for (const item of lista) {
            const cartao = porCodigo.get(String(item.codigo));
            if (!cartao) {
                problemas.push(`Cartão ${item.codigo} não pertence a esta conta`);
                continue;
            }
            const novo = dadosCartao(item);
            const nome = `${cartao.cartao} - ${cartao.nome}`;
            for (const campo of ["produto_conciliadora_id", "meio_captura_conciliadora_id"]) {
                if (novo[campo].length > 10 || /[^\w.-]/.test(novo[campo])) problemas.push(`Cartão ${nome}: ${LOG_CARTAO.rotulos[campo]} inválido`);
            }
            if (novo.integrar_conciliadora === "S" && (!novo.produto_conciliadora_id || !novo.meio_captura_conciliadora_id)) {
                problemas.push(`Cartão ${nome}: para integrar, escolha o produto e o meio de captura da Conciliadora`);
            }
            const antes = dadosCartao(cartao);
            if (Object.keys(novo).some((k) => novo[k] !== antes[k])) mudancas.push({ cartao, antes, novo, nome });
        }
        if (problemas.length) return camposInvalidos(res, problemas);

        await contasMovimento.sequelize.transaction(async (transaction) => {
            for (const m of mudancas) {
                await contasMovimento.sequelize.query(`
                    UPDATE ${bancoEmpresa.prefixo()}_financeiro.ct_cartao
                       SET INTEGRAR_CONCILIADORA = :integrar, PRODUTO_CONCILIADORA_ID = :produto, MEIO_CAPTURA_CONCILIADORA_ID = :meio
                     WHERE CODIGO = :codigo AND CONTA = :conta`, {
                    transaction,
                    replacements: {
                        integrar: m.novo.integrar_conciliadora, produto: m.novo.produto_conciliadora_id || null,
                        meio: m.novo.meio_captura_conciliadora_id || null, codigo: m.cartao.codigo, conta,
                    },
                });
            }
        });
        for (const m of mudancas) {
            await auditoria.registrar(req, { ...LOG_CARTAO, registroId: m.cartao.codigo, acao: "A", antes: m.antes, depois: m.novo, descricao: `${m.nome} (conta ${conta})` });
        }
        res.json({ message: mudancas.length ? `${mudancas.length} cartão(ões) atualizado(s).` : "Nenhuma alteração nos cartões.", alterados: mudancas.length });
    } catch (erro) {
        console.error("Erro ao salvar os cartões da conta movimento:", erro);
        res.status(500).json({ message: "Erro ao salvar os cartões da conta movimento." });
    }
};
