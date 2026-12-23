const Op = require("sequelize").Op;
const { limpar: limparDocumento } = require('../../utils/documentos'); // CPF/CNPJ com letras (CNPJ alfanumérico)
const contasMovimento = require("../../models/financeiro/contas_movimento");
const mvConta = require("../../models/financeiro/mv_conta");
const helper = require("../../utils/helper.util");
const Filial = require("../../models/parametro/empresa");
const Banco = require("../../models/financeiro/banco");
const { Sequelize } = require("sequelize");
const auditoria = require("../../utils/auditoria");
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require("../../utils/filiais_usuario");
const contasAcesso = require("../../services/financeiro/contas_acesso");
const { compilar, sqlComValores, ErroFiltro } = require("../../utils/filtro_avancado");
const colunasGrid = require("../../utils/colunas_grid");
const filtrosConta = require("./contas_movimento_filtros");
const projuris = require("../../utils/projuris_campo");
const { QueryTypes } = require("sequelize");
const db_financeiro = require("../../databases/sq_financeiro");
const saldoContas = require("../../services/financeiro/saldo_contas");
const agenciaBancaria = require("../../utils/agencia_bancaria");
// Carregado no uso: o serviço abre a conexão do banco, que os testes do Open Finance não têm
const chequeImpressao = () => require("../../services/financeiro/cheque_impressao");
const consultar = (sql, replacements, transaction) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const P = () => bancoEmpresa.prefixo();
const NAO_LIBERADA = "Conta movimento não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial e Contas do colaborador).";

// Permissões (Cadastros > Colaboradores > Permissões de Acesso > Aba Financeiro > Cadastros > 122 - Contas movimento).
// Habilitar o Open Finance usa a mesma permissão de Alterar.
const PERMISSAO_NOVO = "122.02";
const PERMISSAO_ALTERAR = "122.03";
const PERMISSAO_EXCLUIR = "122.04";
const CAMINHO_PERMISSAO = "Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 122 - Contas movimento";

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
        // Campos do desktop (DESKTOP, abaixo): mesmos rótulos da tela
        limite: "Limite", valor_automatico: "Preencher o valor pago na baixa de recebimento", pix: "Movimenta Pix", chave_pix: "Chave Pix",
        plano_financeiro_pix_id: "Plano financeiro do Pix", centro_custo_pix_id: "Centro de custo do Pix",
        tipo_carteira: "Tipo da carteira", codigo_carteira: "Código da carteira", codigo_convenio: "Código do convênio",
        conta_contabil_id: "Conta contábil", historico_recebimento_id: "Histórico padrão no recebimento", historico_pagamento_id: "Histórico padrão no pagamento",
        ofx_banco: "ID do banco (OFX)", ofx_agencia: "ID da agência (OFX)", ofx_conta: "ID da conta (OFX)",
        tef: "TEF", gerar_bi: "Gerar BI", nextop_id: "ID na Nextop", projuris_id: projuris.ROTULO,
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
async function montarDados(corpo, atual, req = null) {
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
    // ID interna (Ledger): número inteiro, 0 = sem
    const idInterna = textoCampo(valor("id_interna"));
    dados.id_interna = idInterna === "" ? 0 : Number(idInterna);
    if (!Number.isInteger(dados.id_interna) || dados.id_interna < 0 || dados.id_interna > 2147483647) problemas.push("ID interna: informe um número inteiro");

    if (!dados.nome) problemas.push("Descrição é obrigatória");
    // Como o desktop (CadConta.pas): a descrição não se repete (sem diferenciar maiúsculas de minúsculas)
    if (dados.nome) {
        const [repetida] = await consultar(`SELECT CODIGO AS codigo FROM ${bancoEmpresa.banco("financeiro")}.ct_mvto WHERE TRIM(NOME) = :nome AND CODIGO <> :codigo LIMIT 1`,
            { nome: dados.nome, codigo: atual ? Number(atual.codigo) || 0 : 0 });
        if (repetida) problemas.push(`Já existe a conta movimento ${repetida.codigo} com a descrição "${dados.nome}"`);
    }
    if (!TIPOS_CONTA[dados.tipo_conta]) problemas.push("Tipo de conta inválido (use Bancária, Caixa, Financeiro ou Transição)");
    // Conta bancária: agência e número da conta obrigatórios (regra do desktop)
    if (dados.tipo_conta === "B") {
        if (!dados.agencia) problemas.push("Agência é obrigatória para contas bancárias");
        if (!dados.conta) problemas.push("Conta corrente é obrigatória para contas bancárias");
    }
    for (const [campo, max] of Object.entries(TAMANHOS)) {
        const rotulo = LOG.rotulos[campo];
        if (dados[campo].length > max) problemas.push(`${rotulo} aceita no máximo ${max} caracteres`);
    }

    if (!dados.filial || !/^\d+$/.test(String(dados.filial))) {
        problemas.push("Empresa / Filial é obrigatória");
    } else if (!(await Filial.findOne({ where: { codigo: dados.filial }, attributes: ["codigo"] }))) {
        problemas.push(`Empresa / Filial ${dados.filial} não encontrada`);
    } else if (req && !(await filiais.liberada(req, dados.filial))) {
        problemas.push(`Empresa / Filial ${dados.filial} não está liberada para você (Cadastros > Colaboradores > Liberação de filial)`);
    }

    // Sem banco o SAX grava '000-0'
    if (!dados.banco || dados.banco === "000-0") {
        dados.banco = "000-0";
        if (dados.tipo_conta === "B") problemas.push("Banco é obrigatório para contas bancárias");
    } else if (!(await Banco.findOne({ where: { codigo: dados.banco }, attributes: ["codigo"] }))) {
        problemas.push(`Banco ${dados.banco} não encontrado`);
    }

    const conciliadora = await montarConciliadora(b, problemas);
    const atualDesktop = atual ? await lerDesktop(Number(atual.codigo)) : {};
    const desktop = await montarDesktop(b, atual, atualDesktop, dados.tipo_conta, problemas);

    if (atual) {
        // Como o desktop (CadConta.FormShow): conta usada por um tipo de recebimento com cobrança homologada não muda os dados da cobrança
        const homologado = await cobrancaHomologada(Number(atual.codigo));
        if (homologado) {
            const mudou = Object.entries(TRAVADOS_HOMOLOGACAO).filter(([campo]) => {
                if (DESKTOP[campo]) return campo in atualDesktop && desktop[campo] !== undefined && String(desktop[campo]) !== String(atualDesktop[campo]);
                return textoCampo(atual[campo]).toUpperCase() !== String(dados[campo]).toUpperCase();
            }).map(([, rotulo]) => rotulo);
            if (mudou.length) problemas.push(`O tipo de pagamento/recebimento ${homologado.codigo} - ${homologado.nome} usa esta conta e já teve a cobrança homologada; não é possível alterar: ${mudou.join(", ")}`);
        }
        // Como o desktop (ComboBox9Change): conta bancária com cartões não muda de tipo
        if (atual.tipo_conta === "B" && dados.tipo_conta !== "B" && (await temCartoes(Number(atual.codigo)))) {
            problemas.push("Não é possível mudar o tipo de uma conta bancária que tem cartões cadastrados");
        }
    }

    return { dados, conciliadora, desktop, atualDesktop, problemas };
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
const SEM_COLUNAS = "Esta base ainda não tem os campos da Conciliadora (atualize o MaestriaTech desktop)";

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

/** Conta existe, é de empresa liberada e está liberada ao usuário (Colaboradores > Liberação de filial e Contas do colaborador). */
async function contaLiberada(req, codigo) {
    const conta = await contasMovimento.findOne({ where: { codigo }, attributes: ["codigo", "filial"] });
    return contasAcesso.visivel(req, conta && conta.get({ plain: true }));
}

const camposInvalidos = (res, problemas) =>
    res.status(422).json({ message: `Revise os campos: ${problemas.join("; ")}.`, campos: problemas });

/*
 * Demais campos que o cadastro do desktop grava (CadConta.pas, btnGravarClick): limite, valor automático, TEF, BI, Pix,
 * cobrança bancária (carteira e convênio), contabilidade (conta contábil e históricos), identificação do extrato OFX e
 * Nextop. Lidos e gravados por SQL (não estão no model, para a listagem não depender deles) e só as colunas que a base
 * tem; só os campos enviados são gravados. Vínculos: 0 = "sem vínculo", como o desktop.
 */
const DESKTOP = {
    limite: { coluna: "LIMITE", tipo: "moeda", rotulo: "Limite" },
    valor_automatico: { coluna: "VLR_AUT", tipo: "sn", rotulo: "Preencher o valor pago na baixa de recebimento" },
    pix: { coluna: "PIX", tipo: "sn", rotulo: "Movimenta Pix" },
    // Só do SAX Web (script_pdv.sql, seção 8): chave do QR Code estático do SAX PDV
    chave_pix: { coluna: "CHAVE_PIX", tipo: "chave_pix", rotulo: "Chave Pix" },
    plano_financeiro_pix_id: {
        coluna: "ID_PLANOFINANCEIRO_PIX", tipo: "vinculo", rotulo: "Plano financeiro do Pix",
        tabela: () => `${P()}_principal.plano_financeiro`, chave: "CODIGO", nome: "TRIM(NOME)", ativo: "ATIVO = 'S'",
    },
    centro_custo_pix_id: {
        coluna: "ID_CENTROCUSTO_PIX", tipo: "vinculo", rotulo: "Centro de custo do Pix",
        tabela: () => `${P()}_principal.centro_custo`, chave: "CODIGO", nome: "TRIM(NOME)", ativo: "IFNULL(ATIVO, 'S') <> 'N'",
    },
    tipo_carteira: { coluna: "TIPOCARTEIRA", tipo: "lista", valores: { SR: "Sem registro", RG: "Com registro" }, rotulo: "Tipo da carteira" },
    codigo_carteira: { coluna: "CODIGOCARTEIRA", tipo: "texto", max: 20, rotulo: "Código da carteira" },
    codigo_convenio: { coluna: "CODIGOCONVENIO", tipo: "texto", max: 20, rotulo: "Código do convênio" },
    conta_contabil_id: {
        coluna: "LIG_ID_CONTA_CONTABIL", tipo: "vinculo", rotulo: "Conta contábil",
        tabela: () => `${P()}_principal.plano_contabil`, chave: "CODIGO", nome: "CONCAT(TRIM(COD_CONTABIL), ' ', TRIM(NOME))",
        ativo: "ATIVA = 'S' AND ANA_SIN = 'A'", inativo: "inativa ou sintética (escolha uma conta analítica ativa)", feminino: true,
    },
    historico_recebimento_id: {
        coluna: "LIG_ID_HISTORICO", tipo: "vinculo", rotulo: "Histórico padrão no recebimento",
        tabela: () => `${P()}_principal.contabil_historico`, chave: "ID_HISTORICO", nome: "TRIM(DESCRICAO)",
    },
    historico_pagamento_id: {
        coluna: "LIG_ID_HISTORICO_PAGAR", tipo: "vinculo", rotulo: "Histórico padrão no pagamento",
        tabela: () => `${P()}_principal.contabil_historico`, chave: "ID_HISTORICO", nome: "TRIM(DESCRICAO)",
    },
    ofx_banco: { coluna: "BANKID", tipo: "texto", max: 10, rotulo: "ID do banco (OFX)" },
    ofx_agencia: { coluna: "BRANCHID", tipo: "texto", max: 10, rotulo: "ID da agência (OFX)" },
    ofx_conta: { coluna: "ACCTID", tipo: "texto", max: 20, rotulo: "ID da conta (OFX)" },
    tef: { coluna: "TEF", tipo: "sn01", rotulo: "TEF" },
    gerar_bi: { coluna: "GERAR_BI", tipo: "sn", rotulo: "Gerar BI" },
    nextop_id: { coluna: "NEXTOP_ID", tipo: "inteiro", min: 0, max: 999, rotulo: "ID na Nextop" },
    // Conta do ProJuris (aba ProJuris do desktop, CadConta.pas): código numérico guardado em texto
    projuris_id: { coluna: "PROJURIS_ID", tipo: "projuris", rotulo: projuris.ROTULO },
};
// Campos de cobrança que o desktop trava quando um tipo de recebimento com cobrança homologada usa a conta (CadConta.FormShow)
const TRAVADOS_HOMOLOGACAO = { tipo_conta: "Tipo de conta", banco: "Banco", agencia: "Agência", conta: "Conta", codigo_convenio: "Código do convênio", codigo_carteira: "Código da carteira", tipo_carteira: "Tipo da carteira" };

async function colunasDesktop() {
    const existentes = await colunasDe("ct_mvto");
    return Object.keys(DESKTOP).filter((c) => existentes.has(DESKTOP[c].coluna));
}

/** Valor normalizado de um campo do desktop, como a tela usa ("S"/"N", número, texto). */
function normalizarDesktop(campo, v) {
    const d = DESKTOP[campo];
    if (d.tipo === "sn") return v === "S" ? "S" : "N";
    if (d.tipo === "sn01") return Number(v) === 1 ? "S" : "N";
    if (d.tipo === "moeda") return Math.round((Number(v) || 0) * 100) / 100;
    if (d.tipo === "vinculo" || d.tipo === "inteiro") return Number(v) || 0;
    if (d.tipo === "lista") return v === null || v === undefined ? "" : String(v).trim();
    return v === null || v === undefined ? "" : String(v).trim();
}

/** Campos do desktop gravados na conta ({} se a base não tem nenhum). */
async function lerDesktop(codigo) {
    const campos = await colunasDesktop();
    if (!campos.length) return {};
    const [linha] = await consultar(`SELECT ${campos.map((c) => `${DESKTOP[c].coluna} AS ${c}`).join(", ")}
        FROM ${bancoEmpresa.banco("financeiro")}.ct_mvto WHERE CODIGO = :codigo`, { codigo });
    return linha ? Object.fromEntries(campos.map((c) => [c, normalizarDesktop(c, linha[c])])) : {};
}

async function vinculoDesktop(campo, codigo) {
    const d = DESKTOP[campo];
    const [linha] = await consultar(`SELECT ${d.nome} AS nome${d.ativo ? `, IF(${d.ativo}, 1, 0) AS ativo` : ""}
        FROM ${d.tabela()} WHERE ${d.chave} = :codigo LIMIT 1`, { codigo });
    return linha ? { nome: String(linha.nome ?? "").trim(), ativo: d.ativo ? Number(linha.ativo) === 1 : true } : null;
}

/** "código - nome" dos vínculos do desktop, no formato que a tela usa. */
async function descricoesDesktop(valores) {
    const descricoes = {};
    for (const [campo, d] of Object.entries(DESKTOP)) {
        const codigo = d.tipo === "vinculo" ? Number(valores[campo]) || 0 : 0;
        if (codigo > 0) {
            const v = await vinculoDesktop(campo, codigo);
            descricoes[campo] = `${codigo} - ${v === null ? "(não encontrado)" : v.nome || "(sem nome)"}`;
        }
    }
    return descricoes;
}

/** Tipo de recebimento com cobrança homologada que usa a conta ({ codigo, nome } ou null). */
async function cobrancaHomologada(codigo) {
    if (!codigo || !(await colunasDe("tip_rece")).has("COBRANCA_HOMOLOGADA")) return null;
    const [t] = await consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${bancoEmpresa.banco("financeiro")}.tip_rece
        WHERE COBRANCA_HOMOLOGADA = 'S' AND CONTA = :codigo ORDER BY CODIGO LIMIT 1`, { codigo });
    return t || null;
}

async function temCartoes(codigo) {
    if (!codigo) return false;
    const [c] = await consultar(`SELECT 1 AS ok FROM ${bancoEmpresa.banco("financeiro")}.ct_cartao WHERE CONTA = :codigo LIMIT 1`, { codigo });
    return !!c;
}

/**
 * Monta e confere os campos do desktop enviados (inclusão: atual = null, valem os padrões do desktop).
 * `tipoConta` é o tipo já conferido da conta. Devolve os valores a gravar (só as colunas que a base tem).
 */
async function montarDesktop(corpo, atual, atualDesktop, tipoConta, problemas) {
    const campos = await colunasDesktop();
    const dados = {};
    const anterior = (c) => (atual ? atualDesktop[c] : undefined);
    for (const campo of campos) {
        const d = DESKTOP[campo];
        const enviado = corpo[campo] !== undefined;
        if (!enviado && atual) continue;
        const bruto = enviado ? corpo[campo] : null;
        const texto = bruto === null || bruto === undefined ? "" : String(bruto).trim();
        if (d.tipo === "sn" || d.tipo === "sn01") {
            dados[campo] = bruto === true || texto.toUpperCase() === "S" || texto === "1" ? "S" : "N";
        } else if (d.tipo === "moeda") {
            const n = texto === "" ? 0 : Number(texto.replace(",", "."));
            if (!Number.isFinite(n) || n < 0 || n > 99999999.99) problemas.push(`${d.rotulo}: informe um valor entre 0 e 99.999.999,99`);
            else dados[campo] = Math.round(n * 100) / 100;
        } else if (d.tipo === "inteiro") {
            const n = texto === "" ? 0 : Number(texto);
            if (!Number.isInteger(n) || n < d.min || n > d.max) problemas.push(`${d.rotulo}: informe um número inteiro de ${d.min} a ${d.max}`);
            else dados[campo] = n;
        } else if (d.tipo === "lista") {
            // Sem escolha o desktop grava "Com registro" (RadioGroupTipoCarteira sem item marcado)
            const v = texto.toUpperCase() || "RG";
            if (!d.valores[v]) problemas.push(`${d.rotulo} inválido (use ${Object.values(d.valores).join(" ou ")})`);
            else dados[campo] = v;
        } else if (d.tipo === "projuris") {
            const r = projuris.validar(texto, "texto");
            if (r.problema) problemas.push(r.problema);
            else dados[campo] = r.valor;
        } else if (d.tipo === "chave_pix") {
            // CPF, CNPJ, e-mail, celular ou chave aleatória, gravada como o banco usa (só números, +55..., minúsculas)
            const chave = texto ? require("../../services/vendas/pdv/pix/brcode").normalizarChave(texto) : null;
            if (texto && !chave) problemas.push(`${d.rotulo} inválida: informe o CPF, o CNPJ, o e-mail, o celular com DDD ou a chave aleatória`);
            else dados[campo] = chave ? chave.chave : "";
        } else if (d.tipo === "texto") {
            if (texto.length > d.max) problemas.push(`${d.rotulo} aceita no máximo ${d.max} caracteres`);
            else dados[campo] = texto;
        } else if (d.tipo === "vinculo") {
            if (texto === "" || texto === "0") {
                dados[campo] = 0;
            } else if (!/^\d+$/.test(texto)) {
                problemas.push(`${d.rotulo}: código inválido`);
            } else {
                const v = await vinculoDesktop(campo, Number(texto));
                if (v === null) problemas.push(`${d.rotulo} ${texto} não encontrad${d.feminino ? "a" : "o"}`);
                // Vínculo inativo só é recusado quando muda (o já gravado continua valendo, como no desktop)
                else if (!v.ativo && Number(texto) !== Number(anterior(campo) || 0)) problemas.push(`${d.rotulo} ${texto} - ${v.nome}: ${d.inativo || "inativo"}`);
                else dados[campo] = Number(texto);
            }
        }
    }

    const valor = (c) => (dados[c] !== undefined ? dados[c] : anterior(c));
    // Limite só vale para conta bancária (o desktop só habilita o campo nela)
    if (campos.includes("limite") && tipoConta !== "B" && Number(valor("limite") || 0) !== 0) dados.limite = 0;
    // Pix: plano financeiro e centro de custo obrigatórios (CadConta.btnGravarClick)
    if (valor("pix") === "S") {
        if (campos.includes("plano_financeiro_pix_id") && !Number(valor("plano_financeiro_pix_id"))) problemas.push("Plano financeiro do Pix é obrigatório para contas que movimentam Pix");
        if (campos.includes("centro_custo_pix_id") && !Number(valor("centro_custo_pix_id"))) problemas.push("Centro de custo do Pix é obrigatório para contas que movimentam Pix");
    }
    return dados;
}

async function gravarDesktop(codigo, valores, transaction = null) {
    const campos = Object.keys(valores);
    if (!campos.length) return;
    const gravar = (c) => (DESKTOP[c].tipo === "sn01" ? (valores[c] === "S" ? 1 : 0) : valores[c]);
    await db_financeiro.query(
        `UPDATE ${bancoEmpresa.banco("financeiro")}.ct_mvto SET ${campos.map((c) => `${DESKTOP[c].coluna} = :${c}`).join(", ")} WHERE CODIGO = :codigo`,
        { replacements: { ...Object.fromEntries(campos.map((c) => [c, gravar(c)])), codigo }, transaction });
}

/** Valores do desktop para o log: vínculos 0 aparecem vazios e flags "N" na inclusão não contam. */
const desktopParaLog = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, DESKTOP[k] && DESKTOP[k].tipo === "vinculo" ? x || "" : x]));

// Buscas da tela (conta contábil e históricos da contabilidade): { total, data } no formato do modal de busca
const BUSCAS_CONTABEIS = {
    conta_contabil: {
        tabela: () => `${P()}_principal.plano_contabil`, chave: "CODIGO",
        campos: "CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(COD_CONTABIL) AS cod_contabil, TRIM(COD_RELACIONAL) AS cod_relacional, ANA_SIN AS ana_sin",
        // sinteticas=S (resumo do balancete): também as contas sintéticas
        filtro: (q) => `CODIGO IS NOT NULL AND CODIGO > 0 AND ATIVA = 'S'${q.sinteticas === "S" ? "" : " AND ANA_SIN = 'A'"}`,
        texto: ["NOME", "COD_CONTABIL", "COD_RELACIONAL"], ordem: "COD_CONTABIL",
    },
    historico_contabil: {
        tabela: () => `${P()}_principal.contabil_historico`, chave: "ID_HISTORICO",
        campos: "ID_HISTORICO AS codigo, TRIM(DESCRICAO) AS nome, TRIM(COD_RELACIONAL) AS cod_relacional",
        filtro: "ID_HISTORICO > 0", texto: ["DESCRICAO", "COD_RELACIONAL"], ordem: "DESCRICAO",
    },
};

/** GET /contas_movimento/busca/:tipo?texto=&offset=&limit= — conta contábil (analíticas ativas; com sinteticas=S, também as sintéticas) ou histórico contábil. */
// Impressão de cheques (ConfigCheque.pas): texto do cheque, espaçamento, condensado e negrito da conta
const ROTULOS_CHEQUE = { cheque_configuracao: "Texto do cheque", espacamento: "Linhas por polegada", condensado: "Condensado", negrito: "Negrito" };
const chequeParaLog = (c) => ({ cheque_configuracao: c.configuracao.trim(), espacamento: c.espacamento, condensado: c.condensado ? "S" : "N", negrito: c.negrito ? "S" : "N" });
const previaCheque = (texto) => (String(texto || "").trim() ? chequeImpressao().montar(texto, chequeImpressao().EXEMPLO) : { linhas: [], avisos: [] });

/** GET /contas_movimento/:id/cheque: configuração, campos que podem ser usados e a prévia com um cheque de exemplo. */
module.exports.cheque = async function (req, res) {
    try {
        const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
        if (!codigo || !(await contaLiberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
        const c = await chequeImpressao().ler(codigo);
        const erros = chequeImpressao().conferir(c.configuracao);
        return res.json({ ...c, campos: chequeImpressao().CAMPOS, erros, previa: previaCheque(c.configuracao), pode_alterar: await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId) });
    } catch (erro) {
        console.error("Configuração do cheque da conta:", erro);
        return res.status(500).json({ message: "Erro ao consultar a configuração do cheque." });
    }
};

/** POST /contas_movimento/cheque/previa: { configuracao } → linhas do cheque de exemplo, sem gravar. */
module.exports.chequePrevia = function (req, res) {
    const texto = String((req.body && req.body.configuracao) || "");
    if (texto.length > chequeImpressao().LIMITE_TEXTO) return res.status(422).json({ message: chequeImpressao().conferir(texto)[0] });
    return res.json({ ...previaCheque(texto), erros: chequeImpressao().conferir(texto) });
};

/** PUT /contas_movimento/:id/cheque (122.03): { configuracao, espacamento '6'|'8', condensado, negrito }. */
module.exports.salvarCheque = async function (req, res) {
    try {
        if (!(await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId))) return semPermissao(res, "alterar contas movimento", "Alterar (122.03)");
        const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
        if (!codigo || !(await contaLiberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
        const corpo = req.body || {};
        const sim = (v) => v === true || v === "S" || v === 1 || v === "1";
        const erros = chequeImpressao().conferir(corpo.configuracao);
        if (!["6", "8"].includes(String(corpo.espacamento))) erros.push("Escolha 6 ou 8 linhas por polegada.");
        if (erros.length) return res.status(422).json({ message: erros.join(" "), erros });
        const antes = await chequeImpressao().ler(codigo);
        const depois = await chequeImpressao().gravar(codigo, { configuracao: corpo.configuracao, espacamento: String(corpo.espacamento), condensado: sim(corpo.condensado), negrito: sim(corpo.negrito) });
        await auditoria.registrar(req, { tabela: LOG.tabela, entidade: LOG.entidade, registroId: codigo, acao: "A", antes: chequeParaLog(antes), depois: chequeParaLog(depois), rotulos: ROTULOS_CHEQUE });
        return res.json({ message: "Configuração do cheque gravada.", ...depois });
    } catch (erro) {
        console.error("Gravar a configuração do cheque da conta:", erro);
        return res.status(500).json({ message: "Erro ao gravar a configuração do cheque." });
    }
};

module.exports.buscaContabil = async function (req, res) {
    const b = BUSCAS_CONTABEIS[req.params.tipo];
    if (!b) return res.status(404).json({ message: "Busca não encontrada." });
    try {
        const q = req.query;
        const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
        const limit = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 100);
        const texto = String(q.texto || "").trim();
        const cond = [typeof b.filtro === "function" ? b.filtro(q) : b.filtro];
        const valores = { offset, limit };
        // "12," busca o código exato, como os demais modais
        const codigo = /^(\d+)\s*[^\w\s]$/.exec(texto);
        if (codigo) {
            cond.push(`${b.chave} = :codigo`);
            valores.codigo = Number(codigo[1]);
        } else if (texto) {
            cond.push(`(${b.chave} = :numero OR ${b.texto.map((c) => `${c} LIKE :texto`).join(" OR ")})`);
            valores.numero = /^\d+$/.test(texto) ? Number(texto) : -1;
            valores.texto = `%${texto.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
        }
        const onde = cond.join(" AND ");
        const [[{ total }], data] = await Promise.all([
            consultar(`SELECT COUNT(*) AS total FROM ${b.tabela()} WHERE ${onde}`, valores),
            consultar(`SELECT ${b.campos} FROM ${b.tabela()} WHERE ${onde} ORDER BY ${b.ordem} LIMIT :offset, :limit`, valores),
        ]);
        res.json({ total: Number(total) || 0, data });
    } catch (erro) {
        console.error("Erro na busca contábil de contas movimento:", erro);
        res.status(500).json({ message: "Erro ao buscar." });
    }
};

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

/**
 * Contas da página que recebem o saldo conciliado na listagem: só as ativas e fora dos tipos de `tipo_conta__nin` (as
 * demais aparecem com saldo zero, como antes). O cálculo é o de services/financeiro/saldo_contas.js.
 */
async function contasComSaldo(contasIds, tipoContaNin) {
    if (!contasIds.length) return [];
    const where = { codigo: contasIds, ativa: 'S' };
    const fora = typeof tipoContaNin === 'string' ? tipoContaNin.split(',').map((t) => t.trim()).filter(Boolean) : tipoContaNin;
    if (fora && fora.length) where.tipo_conta = { [Op.notIn]: fora };
    const contas = await contasMovimento.findAll({ attributes: ['codigo'], where, raw: true });
    return contas.map((c) => c.codigo);
}

// Campos do cadastro aceitos na ordenação (as colunas extras da grid ordenam pela própria expressão)
const CAMPOS_ORDENACAO = ["codigo", "nome", "filial", "banco", "agencia", "conta", "titular", "tipo_conta", "saldo_sistema", "saldo_conciliado", "ativa", "open_finance"];

/*
 * Condições da listagem (também usadas na contagem e na exportação). Visibilidade como no desktop, em todas as telas:
 *  - só contas das empresas liberadas ao usuário (Colaboradores > Liberação de filial; supervisor e acesso restrito: todas);
 *  - quem não é supervisor só vê as contas liberadas a ele em Colaboradores > Contas do colaborador (conta_vendedor),
 *    como a consulta de contas do desktop (Contas.pas). Regra única em services/financeiro/contas_acesso.js; o antigo
 *    parâmetro liberadas_colaborador=S é aceito e não muda nada.
 */
async function condicoesListagem(req) {
    const q = req.query;
    const cond = [];

    const permitidas = await filiais.permitidas(req);
    const pedidas = q.filial !== undefined && q.filial !== ""
        ? String(q.filial).split(",").map((f) => parseInt(helper.verificarDecodificarPk(f), 10)).filter((f) => Number.isInteger(f))
        : null;
    if (pedidas) {
        const visiveis = permitidas === null ? pedidas : pedidas.filter((f) => permitidas.includes(f));
        cond.push({ filial: { [Op.in]: visiveis.length ? visiveis : [-1] } });
    } else if (permitidas !== null) {
        cond.push({ filial: { [Op.in]: permitidas.length ? permitidas : [-1] } });
    }

    const liberadas = await contasAcesso.where(req, "codigo");
    if (Object.keys(liberadas).length) cond.push(liberadas);

    // Ativas: 'S' e 'Z' (conta do sistema, que o desktop sempre mostra como ativa)
    if (q.ativa === "S") cond.push({ ativa: { [Op.ne]: "N" } });
    else if (q.ativa === "N") cond.push({ ativa: "N" });

    if (typeof q.open_finance !== "undefined" && q.open_finance !== "") {
        const ofVal = q.open_finance;
        cond.push({ open_finance: ofVal === "true" || ofVal === "1" || ofVal === "S" });
    }

    if (q.tipo_conta) {
        const tipos = String(q.tipo_conta).split(",").map((t) => t.trim()).filter(Boolean);
        if (tipos.length) cond.push({ tipo_conta: { [Op.in]: tipos } });
    }
    if (q.tipo_conta__nin) {
        const fora = String(q.tipo_conta__nin).split(",").map((t) => t.trim()).filter(Boolean);
        if (fora.length) cond.push({ tipo_conta: { [Op.notIn]: fora } });
    }

    // Código (com pontuação no fim: só o código), descrição, titular, banco, agência ou número da conta
    if (q.texto) helper.tratarBuscaTextoOuCodigo(q.texto, ["nome", "titular", "banco", "agencia", "conta"], cond);

    // Filtro avançado (JSON, catálogo em ./contas_movimento_filtros.js)
    if (q.avancado) {
        const compilado = compilar(q.avancado, filtrosConta.campos(), { permitido: await filtrosConta.permitido(req) });
        if (compilado.sql) cond.push(Sequelize.literal(sqlComValores(compilado, (v) => contasMovimento.sequelize.escape(v))));
    }
    return { [Op.and]: cond };
}

module.exports.index = async function (req, res) {
    try {
        const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
        const limit = req.query.limit === undefined ? 100 : parseInt(req.query.limit, 10);

        let where;
        try {
            where = await condicoesListagem(req);
        } catch (erro) {
            if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
            throw erro;
        }
        if (req.query.somente_total === "1") return res.json({ total: await contasMovimento.count({ where }) });

        // Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
        const catalogo = filtrosConta.colunas();
        const extras = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas, await filtrosConta.permitido(req)).filter((c) => catalogo[c].sql) : [];

        let order = [["codigo", "DESC"]];
        try {
            const pedida = JSON.parse(req.query.ordem || "[]")[0];
            const direcao = pedida && String(pedida.ordem).toLowerCase() === "asc" ? "ASC" : "DESC";
            if (pedida && CAMPOS_ORDENACAO.includes(pedida.campo)) {
                order = [[pedida.campo, direcao], ["codigo", "DESC"]];
            } else if (pedida && extras.includes(pedida.campo)) {
                order = [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ["codigo", "DESC"]];
            }
        } catch (e) { /* ordem inválida: usa a padrão */ }

        const queryOptions = { where, order };
        if (extras.length) queryOptions.attributes = { include: extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]) };
        if (limit !== -1) {
            queryOptions.offset = offset;
            queryOptions.limit = limit > 0 ? limit : 100;
        }

        // Obter contas e contagem em paralelo
        const [contasMovimentoCount, contas] = await Promise.all([
            contasMovimento.count({ where }),
            contasMovimento.findAll(queryOptions)
        ]);

        const contasIds = contas.map(conta => conta.codigo);

        // Saldo conciliado no período (fonte única: services/financeiro/saldo_contas.js, a mesma do Dashboard Financeiro)
        const saldos = await saldoContas.movimentoConciliado(
            await contasComSaldo(contasIds, req.query.tipo_conta__nin),
            { inicio: req.query.data_inicial, fim: req.query.data_final }
        );

        // Montar resposta
        const contasCompleto = contas.map(conta => {
            const contaJson = conta.toJSON();
            const { saldo_anterior = 0, entradas = 0, saidas = 0, saldo = 0 } = saldos[conta.codigo] || {};
            contaJson.movimentos = { entradas, saidas, saldo, saldo_anterior };
            contaJson.saldo_conciliado = saldo;
            return contaJson;
        });

        // Abrir a lista não chama a TecnoSpeed: só as rotinas automáticas do Open Finance chamam (open_finance_cron.js)
        res.json({
            total: contasMovimentoCount,
            data: contasCompleto,
        });
    } catch (error) {
        console.error("Erro ao buscar Contas Movimento:", error);
        res.status(500).json({ error: "Erro interno no servidor" });
    }
};

/** GET /contas_movimento/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosConta.catalogo(req, res);


module.exports.read = async function (req, res) {
    try {
        const conta = await contasMovimento.findOne({
            where: { codigo: helper.verificarDecodificarPk(req.params.id) },
        });

        // Conta de empresa não liberada ou não liberada ao usuário (Contas do colaborador): como se não existisse
        if (!conta || !(await contasAcesso.visivel(req, conta.get({ plain: true })))) {
            return res.status(404).json({ message: conta ? NAO_LIBERADA : "Contas Movimento não encontrado." });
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
        const desktopDaConta = await lerDesktop(conta.codigo);

        // Calcula saldo atual
        const saldoAtual = saldoAnterior + totalEntradas - totalSaidas;

        const contaCompleta = {
            ...conta.toJSON(),
            filial: filial ? filial.toJSON() : null,
            banco: banco ? banco.toJSON() : null,
            ...conciliadoraDaConta,
            conciliadora_descricoes: await descricoesConciliadora(conciliadoraDaConta),
            ...desktopDaConta,
            desktop_descricoes: await descricoesDesktop(desktopDaConta),
            campos_desktop: Object.keys(desktopDaConta),
            cobranca_homologada: await cobrancaHomologada(conta.codigo),
            tem_cartoes: await temCartoes(conta.codigo),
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
        const { dados, conciliadora, desktop, problemas } = await montarDados(req.body, null, req);
        if (problemas.length) return camposInvalidos(res, problemas);
        const contas_movimento = await db_financeiro.transaction(async (transaction) => {
            const nova = await contasMovimento.create(dados, { transaction });
            const codigo = nova.get("codigo");
            await gravarDesktop(codigo, desktop, transaction);
            // Como o desktop (CadConta.btnGravarClick): a conta nova fica liberada aos supervisores e a quem a cadastrou
            await db_financeiro.query(`INSERT IGNORE INTO ${bancoEmpresa.banco("financeiro")}.conta_vendedor (VENDEDOR, CONTA, PADRAO)
                SELECT CODIGO, :codigo, 'N' FROM ${bancoEmpresa.banco("publico")}.cad_vend WHERE SUPERVISOR = 'S' OR CODIGO = :usuario`,
                { replacements: { codigo, usuario: Number(req.userId) || 0 }, transaction });
            return nova;
        });
        await gravarConciliadora(contas_movimento.get("codigo"), conciliadora);
        await auditoria.registrar(req, { ...LOG, registroId: contas_movimento.get("codigo"), acao: "I", depois: { ...paraLog(contas_movimento), ...desktopParaLog(desktop), ...Object.fromEntries(Object.entries(conciliadora).map(([k, x]) => [k, x || ""])) }, descricao: contas_movimento.nome });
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
        if (!foundItem || !(await contasAcesso.visivel(req, foundItem.get({ plain: true })))) {
            return res.status(404).send({ message: foundItem ? NAO_LIBERADA : `Contas Movimento ${id} não encontrado.` });
        }

        const { dados, conciliadora, desktop, atualDesktop, problemas } = await montarDados(req.body, foundItem.get({ plain: true }), req);
        if (problemas.length) return camposInvalidos(res, problemas);

        const conciliadoraAntes = await lerConciliadora(foundItem.get("codigo"));
        // No log, 0 ("sem vínculo" do desktop) aparece vazio
        const semZero = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x || ""]));
        const antes = { ...paraLog(foundItem), ...desktopParaLog(atualDesktop), ...semZero(conciliadoraAntes) };
        await db_financeiro.transaction(async (transaction) => {
            await foundItem.update(dados, { transaction });
            await gravarDesktop(foundItem.get("codigo"), desktop, transaction);
        });
        await gravarConciliadora(foundItem.get("codigo"), conciliadora);
        const depois = { ...paraLog(foundItem), ...desktopParaLog({ ...atualDesktop, ...desktop }), ...semZero({ ...conciliadoraAntes, ...conciliadora }) };
        await auditoria.registrar(req, { ...LOG, registroId: foundItem.get("codigo"), acao: "A", antes, depois, descricao: foundItem.nome });
        res.send({ message: `Contas Movimento ${id} atualizado.` });
    } catch (err) {
        console.log(err);
        res.status(500).send({ message: "Erro na atualização do Contas Movimento " + id });
    }
};

/*
 * Onde a conta movimento é usada: [banco, tabela, colunas, descrição]. Tabela ou coluna ausente na base é ignorada.
 * O desktop (Contas.pas) barra a exclusão com lançamentos (mv_conta), caixa (mov_caixa) e cartões (cartao_mvtos); o
 * SAX Web confere também os demais vínculos, para não deixar códigos órfãos (o desktop grava 0 = "sem vínculo").
 */
const USOS = [
    ["financeiro", "mv_conta", ["CONTA"], "lançamentos da conta"],
    // baixas-somente-leitura: lista de tabelas só consultada (COUNT) para barrar a exclusão da conta
    ["financeiro", "mov_caixa", ["COD_CX"], "aberturas de caixa"],
    ["financeiro", "cartao_mvtos", ["CONTA"], "lançamentos de cartões"],
    ["financeiro", "ct_cartao", ["CONTA"], "cartões configurados na conta"],
    ["financeiro", "antec_cartao", ["CONTA"], "antecipações de cartões"],
    ["financeiro", "tip_rece", ["CONTA"], "tipos de pagamento/recebimento"],
    ["financeiro", "depositos", ["CONTA"], "depósitos"],
    ["financeiro", "desc_duplic", ["CONTA"], "descontos de duplicatas"],
    ["financeiro", "desc_cheques", ["CONTA", "CONTA_ENTRADA", "CONTA_JUROS", "CONTA_IOF", "CONTA_TARIFAS"], "descontos de cheques"],
    ["financeiro", "che_emit", ["CONTA", "CONTA_DESCONTO"], "cheques emitidos"],
    ["financeiro", "cheques", ["CONTA", "CONTA_DEPOSITO", "CONTA_DESCONTO", "CONTA_ORIGEM", "CONTA_DESTINO"], "cheques recebidos"],
    ["financeiro", "saldos_fech", ["CONTA"], "fechamentos de saldo"],
    ["financeiro", "cad_solicitacao_viagem", ["CONTA_ID"], "solicitações de viagem"],
    ["principal", "empresas", ["CONTA_CAIXA"], "conta caixa de empresa"],
    ["principal", "tipo_lancamento_comis_marketplace", ["CONTA_ID"], "lançamentos de comissão de marketplace"],
    ["publico", "cad_extratobanco_tabela", ["CONTA"], "extratos bancários importados"],
];

let colunasExistentes = null;
async function colunasDoBanco() {
    if (colunasExistentes && colunasExistentes.prefixo === P()) return colunasExistentes.lista;
    const linhas = await consultar(
        "SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA IN (:bancos)",
        { bancos: ["financeiro", "principal", "publico"].map((b) => `${P()}_${b}`) });
    colunasExistentes = { prefixo: P(), lista: new Set(linhas.map((l) => `${l.s}.${l.t}.${l.c}`.toLowerCase())) };
    return colunasExistentes.lista;
}

/** Usos de cada conta: { codigo: ["lançamentos da conta (12)", ...] }. */
async function usosDasContas(codigos) {
    const colunas = await colunasDoBanco();
    const usos = {};
    const somar = (codigo, descricao, qtd) => {
        const lista = (usos[codigo] = usos[codigo] || []);
        const existente = lista.find((u) => u.descricao === descricao);
        if (existente) existente.qtd += qtd; else lista.push({ descricao, qtd });
    };
    for (const [banco, tabela, campos, descricao] of USOS) {
        const nomeBanco = `${P()}_${banco}`;
        for (const campo of campos.filter((c) => colunas.has(`${nomeBanco}.${tabela}.${c}`.toLowerCase()))) {
            const linhas = await consultar(`SELECT ${campo} AS conta, COUNT(*) AS qtd FROM ${nomeBanco}.${tabela} WHERE ${campo} IN (:codigos) GROUP BY ${campo}`, { codigos });
            for (const l of linhas) somar(Number(l.conta), descricao, Number(l.qtd) || 0);
        }
    }
    const resultado = {};
    for (const [codigo, lista] of Object.entries(usos)) resultado[codigo] = lista.map((u) => `${u.descricao} (${u.qtd.toLocaleString("pt-BR")})`);
    return resultado;
}

module.exports.delete = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, "excluir contas movimento", "Excluir (122.04)");

    const ids = [...new Set(String(req.params.id || "").split(",").map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
    try {
        const liberadas = await contasAcesso.permitidas(req);
        const visiveis = liberadas === null ? ids : ids.filter((c) => liberadas.includes(c));
        const contas = visiveis.length ? await contasMovimento.findAll({ where: { codigo: { [Op.in]: visiveis }, ...(await filiais.where(req, "filial")) } }) : [];
        if (!contas.length) return res.status(404).json({ message: "Conta movimento não encontrada." });
        if (contas.length < ids.length) {
            const achadas = new Set(contas.map((c) => Number(c.get("codigo"))));
            const faltam = ids.filter((c) => !achadas.has(c));
            return res.status(404).json({ message: `Conta(s) movimento ${faltam.join(", ")} não encontrada(s) ou não liberada(s) para você. Nada foi excluído.` });
        }

        // Conta em uso não é excluída (o caminho é inativar); com alguma em uso, nenhuma das selecionadas é excluída
        const usos = await usosDasContas(ids);
        const bloqueados = [];
        for (const conta of contas) {
            const codigo = Number(conta.get("codigo"));
            const lista = [...(usos[codigo] || [])];
            if (conta.get("open_finance")) lista.push("habilitada no Open Finance");
            if (lista.length) bloqueados.push(`${codigo} - ${String(conta.get("nome") || "").trim()}: ${lista.join(", ")}`);
        }
        if (bloqueados.length) {
            const nenhuma = contas.length > 1 ? " Nenhuma das selecionadas foi excluída." : "";
            return res.status(409).json({ message: `Conta movimento em uso não pode ser excluída; inative o cadastro.${nenhuma} ${bloqueados.join("; ")}`, bloqueados });
        }

        const antes = contas.map((c) => ({ codigo: Number(c.get("codigo")), dados: paraLog(c), descricao: c.get("nome") }));
        await db_financeiro.transaction(async (transaction) => {
            // Liberações da conta aos colaboradores (Colaboradores > Contas do colaborador) saem junto
            await db_financeiro.query(`DELETE FROM ${bancoEmpresa.banco("financeiro")}.conta_vendedor WHERE CONTA IN (:ids)`, { replacements: { ids }, transaction });
            await contasMovimento.destroy({ where: { codigo: { [Op.in]: ids } }, transaction });
        });
        for (const a of antes) {
            await auditoria.registrar(req, { ...LOG, registroId: a.codigo, acao: "E", antes: a.dados, descricao: a.descricao });
        }
        res.json({ message: `${ids.length === 1 ? "Conta movimento excluída" : `${ids.length} contas movimento excluídas`}.` });
    } catch (err) {
        // Vínculo não previsto acima (chave estrangeira do banco): nada foi excluído
        const msg = String((err && err.parent && err.parent.sqlMessage) || (err && err.message) || "");
        if ((err && err.name === "SequelizeForeignKeyConstraintError") || /foreign key constraint fails/i.test(msg)) {
            return res.status(409).json({ message: "A conta movimento ainda é usada em outro cadastro do MaestriaTech; inative-a em vez de excluir. Nada foi excluído." });
        }
        console.error("Erro ao excluir conta movimento:", err);
        res.status(500).json({ message: "Erro ao excluir a conta movimento. Nada foi excluído." });
    }
};

// Endereço e credenciais da TecnoSpeed: configuração da API (OPEN_FINANCE_URL, OPEN_FINANCE_CNPJSH, OPEN_FINANCE_TOKENSH),
// nunca no código (services/financeiro/open_finance_service.js)
const openFinanceConfig = require("../../services/financeiro/open_finance_service");
const openFinanceVinculo = require("../../services/financeiro/open_finance_vinculo");
const openFinanceLicenca = require("../../services/financeiro/open_finance_licenca");

/** Confere a vaga na licença do Open Finance (quantidade contratada na Xkey); sem vaga ou sem a Xkey, responde e devolve false. */
async function vagaNaLicenca(res, cnpjTitular, contaAtual) {
    try {
        await openFinanceLicenca.conferirVaga({ titular: cnpjTitular, contaAtual });
        return true;
    } catch (e) {
        if (!(e instanceof openFinanceLicenca.ErroLicenca)) throw e;
        res.status(e.status).json({ success: false, licenca: true, message: e.message });
        return false;
    }
}

/**
 * Conclui o vínculo da conta com o Open Finance (conexão ativa na TecnoSpeed): grava OPEN_FINANCE, o hash e o id, registra
 * a auditoria, põe a empresa nas rotinas e gera o protocolo do extrato. Usado ao confirmar depois do conector e pelo botão
 * Open Finance quando a conta bancária já tem a conexão ativa num cadastro (open_finance_vinculo.procurar).
 */
async function concluirVinculo(req, conta, id, accountHash, openfinanceId, cnpjLimpo) {
    // Atualiza a conta definindo OPEN_FINANCE = true, OPENFINANCE_HASH e OPENFINANCE_ID
    const dadosAtualizacao = {
        open_finance: true,
        openfinance_id: openfinanceId
    };

    if (accountHash) {
        dadosAtualizacao.openfinance_hash = accountHash;
    }

    const antes = paraLog(conta);

    await contasMovimento.update(
        dadosAtualizacao,
        { where: { codigo: id } }
    );

    await conta.reload();
    await auditoria.registrar(req, { ...LOG, registroId: conta.get("codigo"), acao: "A", antes, depois: paraLog(conta), descricao: conta.nome });
    // A empresa passa a ser atendida pelas rotinas agendadas do Open Finance (open_finance_empresas.js)
    await openFinanceConfig.conferirEmpresa().catch((e) => console.error("[Open Finance] lista de empresas:", e.message || e));

    // Gera automaticamente o protocolo de busca de extrato (POST /statement/openfinance) ao concluir o vínculo
    const resultadoProtocolo = await openFinanceConfig.gerarProtocoloExtrato(
        accountHash,
        cnpjLimpo,
        null,
        null,
        // Com a conta: avisa no sino a situação da liberação no banco (pendente, liberado...), sem repetir
        { forcar: true, conta: { codigo: id, nome: String(conta.nome || "").trim() }, aposVinculo: true }
    );

    if (resultadoProtocolo.ok) {
        setImmediate(() => {
            openFinanceConfig.sincronizarConta(id, { usuario: req.userId })
                .catch((e) => console.error("[Open Finance] sincronização inicial pós-vínculo:", e.message || e));
        });
    }

    const mensagemRetorno = resultadoProtocolo.ok
        ? (resultadoProtocolo.jaAtivo
            ? "Vínculo com o Open Finance concluído com sucesso! O protocolo de busca de extrato já está ativo."
            : "Vínculo com o Open Finance concluído e protocolo de busca de extrato gerado com sucesso!")
        : resultadoProtocolo.situacaoBanco
        ? `Vínculo com o Open Finance concluído. ${resultadoProtocolo.mensagem} O MaestriaTech confere a cada 30 minutos e avisa no sino quando o banco liberar.`
        : `Vínculo com o Open Finance concluído com sucesso, porém não foi possível gerar o protocolo de extrato neste momento (${resultadoProtocolo.mensagem}). Ele será gerado automaticamente na próxima sincronização.`;

    return {
        success: true,
        vinculoConcluido: true,
        protocoloGerado: Boolean(resultadoProtocolo.ok),
        protocoloJaAtivo: Boolean(resultadoProtocolo.jaAtivo),
        protocoloId: resultadoProtocolo.uniqueId || null,
        protocoloMensagem: resultadoProtocolo.mensagem || "",
        openfinanceId: openfinanceId,
        accountHash: accountHash,
        message: mensagemRetorno
    };
}

module.exports.openFinance = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, "habilitar o Open Finance em contas movimento", "Alterar (122.03)");

    try {
        const id = helper.verificarDecodificarPk(req.params.id);

        // Busca a conta de movimento
        const conta = await contasMovimento.findOne({ where: { codigo: id } });
        if (!conta) {
            return res.status(404).json({ message: `Conta movimento ${id} não encontrada!` });
        }
        if (!(await contasAcesso.visivel(req, conta.get({ plain: true })))) return res.status(404).json({ message: NAO_LIBERADA });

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
        const cnpjLimpo = limparDocumento(empresa.cnpj);

        // Quantidade de contas contratada na Xkey (módulo OpenFinance do SAX - OpenFinance): sem vaga, não cadastra nem reaproveita
        if (!(await vagaNaLicenca(res, cnpjLimpo, id))) return;
        const cepLimpo = String(empresa.cep || '').replace(/\D/g, '');

        let headers;
        try {
            headers = openFinanceConfig.cabecalhos();
        } catch (e) {
            return res.status(e.status || 503).json({ message: e.message });
        }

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

        const urlBase = openFinanceConfig.urlBase();
        let payerDiag = null;

        // Envio do cadastro de Pagador
        try {
            const payerUrl = `${urlBase}/payer`;
            const payerPostResponse = await fetch(payerUrl, {
                method: 'POST',
                headers: headers,
                body: JSON.stringify(payerPayload)
            });

            // Se o pagador já existe ou requer ativação via PUT
            if (!payerPostResponse.ok) {
                const payerPostText = await payerPostResponse.text().catch(() => '');
                let payerPostJson = null;
                try { payerPostJson = JSON.parse(payerPostText); } catch (e) { payerPostJson = null; }
                const postDiag = openFinanceConfig.interpretarErroProvedor(payerPostResponse, payerPostText, payerPostJson);

                const putHeaders = {
                    ...headers,
                    'payercpfcnpj': cnpjLimpo
                };

                const payerPutResponse = await fetch(payerUrl, {
                    method: 'PUT',
                    headers: putHeaders,
                    body: JSON.stringify({ statementActived: true })
                });

                if (!payerPutResponse.ok) {
                    const payerPutText = await payerPutResponse.text().catch(() => '');
                    let payerPutJson = null;
                    try { payerPutJson = JSON.parse(payerPutText); } catch (e) { payerPutJson = null; }
                    const putDiag = openFinanceConfig.interpretarErroProvedor(payerPutResponse, payerPutText, payerPutJson);
                    payerDiag = {
                        post: { status: postDiag.status, statusText: postDiag.statusText, headers: postDiag.cabecalhosResposta, motivo: postDiag.motivo || null },
                        put: { status: putDiag.status, statusText: putDiag.statusText, headers: putDiag.cabecalhosResposta, motivo: putDiag.motivo || null }
                    };
                    console.error(`[Open Finance] Falha em POST/PUT ${payerUrl} (pagador ${cnpjLimpo || 'sem CNPJ'}, User-Agent ${headers['User-Agent'] || 'nenhum'}):`, JSON.stringify(payerDiag));
                }
            }
        } catch (errPayer) {
            payerDiag = { erroRede: errPayer.message || String(errPayer) };
            console.error("Erro na comunicação com o Pagador Open Finance:", errPayer);
        }

        // Tratamento dos dados da Conta
        // Agência como o desktop grava (utils/agencia_bancaria.js): no Sicredi "0723.34" é cooperativa 0723 + posto 34 (o posto
        // fica no cadastro para o boleto; a TecnoSpeed recebe só a cooperativa); nos outros bancos o sufixo é o dígito.
        // O dígito do campo Banco ("748-X", "341-7") é do banco, nunca da agência.
        const bankCode = agenciaBancaria.codigoBanco(conta.banco);
        const ag = agenciaBancaria.agencia(conta.agencia, conta.banco);
        const agency = ag.numero;
        const agencyDigit = ag.dv;
        const cc = agenciaBancaria.conta(conta.conta);
        const accountNumber = cc.numero;
        const accountNumberDigit = cc.dv;

        const faltando = [];
        if (!bankCode) faltando.push("banco");
        if (!agency) faltando.push("agência");
        if (!accountNumber) faltando.push("número da conta");
        if (faltando.length) {
            return res.status(422).json({ message: `Preencha no cadastro da conta: ${faltando.join(", ")}.` });
        }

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

        // Antes de cadastrar de novo: a conta bancária já tem cadastro na TecnoSpeed? Com a conexão ativa (no hash da conta
        // ou em outro cadastro do pagador), conclui o vínculo com ele; o cadastro da própria conta ainda esperando o
        // consentimento reenvia o link. Só cadastra (POST /account) quando não há nada aproveitável.
        const existente = await openFinanceVinculo.procurar({
            urlBase,
            headers: accountHeaders,
            hashAtual: conta.openfinance_hash || null,
            dados: { bankCode, agency, accountNumber }
        });
        if (existente && existente.desligado) {
            const { accountHash } = existente.ativo || existente.pendente;
            if (!(await openFinanceVinculo.religar({ urlBase, headers: accountHeaders, accountHash }))) {
                return res.status(502).json({ message: "A TecnoSpeed não religou o extrato desta conta. Tente novamente em instantes." });
            }
        }
        if (existente && existente.ativo) {
            const r = await concluirVinculo(req, conta, id, existente.ativo.accountHash, existente.ativo.openfinanceId, cnpjLimpo);
            return res.json({ ...r, reaproveitado: true, message: `Esta conta bancária já estava conectada ao Open Finance: o vínculo foi concluído com a conexão existente. ${r.message}` });
        }
        if (existente && existente.pendente) {
            return res.json({
                success: true,
                reaproveitado: true,
                openfinanceLink: existente.pendente.openfinanceLink,
                accountHash: existente.pendente.accountHash,
                openfinanceId: "",
                message: "Esta conta já está cadastrada no Open Finance aguardando a autorização no banco. Prossiga com a conexão no conector."
            });
        }

        const accountPayload = [accountData];
        const accountUrl = `${urlBase}/account`;

        // Envio do cadastro da Conta (Account)
        const accountResponse = await fetch(accountUrl, {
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
            const diag = openFinanceConfig.interpretarErroProvedor(accountResponse, textResult, accountResult);
            const statusProvedor = accountResponse.status || 0;
            const infoCabecalhos = diag.resumoCabecalhos ? ` [${diag.resumoCabecalhos}]` : "";
            const detalheMotivo = diag.motivo || "resposta sem corpo";
            const errorMsg = `TecnoSpeed retornou HTTP ${statusProvedor}${diag.statusText ? ` ${diag.statusText}` : ""} em POST /account${infoCabecalhos}: ${detalheMotivo}`;

            console.error(
                `[Open Finance] HTTP ${statusProvedor} em POST ${accountUrl} (pagador ${cnpjLimpo || "sem CNPJ"}, User-Agent ${accountHeaders["User-Agent"] || "nenhum"}, cabecalhos ${JSON.stringify(diag.cabecalhosResposta)}):`,
                textResult.slice(0, 2000)
            );

            // 401/403/5xx do provedor externo respondem 502 na API para o front não confundir com sessão expirada ou falta de permissão do SAX (122.03)
            const statusHttp = (statusProvedor === 401 || statusProvedor === 403 || statusProvedor >= 500 || !statusProvedor)
                ? 502
                : statusProvedor;

            return res.status(statusHttp).json({
                message: errorMsg,
                details: {
                    etapa: "POST /account",
                    url: accountUrl,
                    status: statusProvedor,
                    statusText: diag.statusText,
                    contentType: diag.contentType,
                    headers: diag.cabecalhosResposta,
                    userAgent: accountHeaders["User-Agent"] || null,
                    payerCpfCnpj: cnpjLimpo || null,
                    body: accountResult || diag.corpoBruto,
                    ...(payerDiag ? { payer: payerDiag } : {})
                }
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

        // Sem o link a TecnoSpeed não deixa seguir (ex.: a conta bancária já tem conexão ativa em outro cadastro do pagador):
        // o cadastro novo não serve, e o hash dele não substitui o da conta
        if (!openfinanceLink) {
            const acc = accountResult && Array.isArray(accountResult.accounts) ? accountResult.accounts[0] || {} : accountResult || {};
            const motivo = String(acc.openfinanceLinkUnavailableReason || "").trim();
            console.error(`[Open Finance] POST /account sem link (conta ${id}, pagador ${cnpjLimpo}, hash novo ${accountHash || "nenhum"}): ${motivo || "sem motivo"}`);
            return res.status(409).json({
                success: false,
                accountHash: accountHash || null,
                message: motivo
                    ? `A TecnoSpeed não liberou a conexão desta conta: ${motivo} Confira na TecnoSpeed qual cadastro tem a conexão ativa ou fale com o suporte.`
                    : "A TecnoSpeed não devolveu o link do conector para esta conta. Tente novamente mais tarde ou fale com o suporte."
            });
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

// Situações da TecnoSpeed em que a conta não tem conexão com o banco (o vínculo não é concluído)
const SITUACOES_SEM_CONEXAO = new Set(['FALHA', 'REVOGADO', 'INATIVO', 'PENDENTE_ATIVACAO']);

module.exports.confirmarOpenFinance = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, "habilitar o Open Finance em contas movimento", "Alterar (122.03)");

    try {
        const id = helper.verificarDecodificarPk(req.params.id);
        const { accountHash, openfinanceId: openfinanceIdBody } = req.body || {};
        if (!(await contaLiberada(req, id))) return res.status(404).json({ message: NAO_LIBERADA });

        let openfinanceIdFinal = openfinanceIdBody || null;
        let accountHashFinal = accountHash || null;

        const conta = await contasMovimento.findOne({ where: { codigo: id } });
        if (!conta) {
            return res.status(404).json({ message: `Conta movimento ${id} não encontrada!` });
        }

        // Se accountHash não veio no payload, busca na conta previamente gravada
        if (!accountHashFinal && conta.openfinance_hash) {
            accountHashFinal = conta.openfinance_hash;
        }

        const empresa = await Filial.findOne({ where: { codigo: conta.filial } });
        const cnpjLimpo = empresa ? limparDocumento(empresa.cnpj) : '';

        // Se ainda não temos o openfinanceId recebido via payload/evento, consulta a TecnoSpeed via GET /account/:accountHash
        if (!openfinanceIdFinal && accountHashFinal) {
            let headers;
            try {
                headers = openFinanceConfig.cabecalhos(cnpjLimpo);
            } catch (e) {
                return res.status(e.status || 503).json({ message: e.message });
            }

            try {
                const getUrl = `${openFinanceConfig.urlBase()}/account/${accountHashFinal}`;
                const getAccountResponse = await fetch(getUrl, {
                    method: 'GET',
                    headers: headers
                });

                if (getAccountResponse.ok) {
                    const getData = await getAccountResponse.json();
                    const accObj = getData.accounts || getData;
                    if (accObj) {
                        // Conexão que falhou, foi revogada ou ainda não foi autorizada pode manter o id da anterior: não conclui
                        // (a Chavenco ficou 2 meses "habilitada" com a conexão em FALHA)
                        const situacao = String(accObj.statusOpenfinance || accObj.statusOpenFinance || '').trim().toUpperCase();
                        openfinanceIdFinal = SITUACOES_SEM_CONEXAO.has(situacao) ? null : (accObj.openfinanceId || accObj.openFinanceId || null);
                        if (!accountHashFinal && accObj.accountHash) {
                            accountHashFinal = accObj.accountHash;
                        }
                    }
                } else {
                    const getText = await getAccountResponse.text().catch(() => '');
                    let getJson = null;
                    try { getJson = JSON.parse(getText); } catch (e) { getJson = null; }
                    const diag = openFinanceConfig.interpretarErroProvedor(getAccountResponse, getText, getJson);
                    console.error(
                        `[Open Finance] HTTP ${getAccountResponse.status} em GET ${openFinanceConfig.urlBase()}/account/${String(accountHashFinal).slice(0, 6)}... (pagador ${cnpjLimpo || "sem CNPJ"}, User-Agent ${headers["User-Agent"] || "nenhum"}, cabecalhos ${JSON.stringify(diag.cabecalhosResposta)}):`,
                        getText.slice(0, 2000)
                    );
                }
            } catch (errGet) {
                console.error("Erro ao consultar conta na TecnoSpeed:", errGet);
            }
        }

        // Só pode mudar o campo OPEN_FINANCE = true se a habilitação for concluída e retornar openfinanceId
        if (!openfinanceIdFinal) {
            return res.status(400).json({
                success: false,
                vinculoConcluido: false,
                protocoloGerado: false,
                message: "A habilitação do Open Finance não foi concluída. Necessário realizar todos os passos para habilitação."
            });
        }

        // A vaga é conferida de novo ao concluir (outra conta pode ter sido ligada enquanto o titular autorizava no banco)
        if (!conta.open_finance && !(await vagaNaLicenca(res, cnpjLimpo, id))) return;

        return res.json(await concluirVinculo(req, conta, id, accountHashFinal, openfinanceIdFinal, cnpjLimpo));

    } catch (error) {
        console.error("Erro ao confirmar Open Finance:", error);
        return res.status(500).json({
            message: "Erro interno no servidor ao confirmar o Open Finance",
            error: error.message
        });
    }
};
// Cadastros repetidos no Open Finance (services/financeiro/open_finance_repetidos.js): só o acesso restrito
const openFinanceRepetidos = require("../../services/financeiro/open_finance_repetidos");
const SO_RESTRITO = "Só o acesso restrito (equipe da MaestriaTech) pode conferir e limpar os cadastros repetidos do Open Finance.";

function respostaErroOpenFinance(res, e, acao) {
    if (e && e.status && e.status < 600) return res.status(e.status >= 500 || e.status === 401 || e.status === 403 ? 502 : e.status).json({ message: e.message });
    console.error(`[Open Finance] Erro ao ${acao} os cadastros repetidos:`, e);
    return res.status(500).json({ message: `Não foi possível ${acao} os cadastros repetidos do Open Finance.`, error: e.message });
}

// GET /contas_movimento/open_finance_repetidos
module.exports.openFinanceRepetidos = async function (req, res) {
    if (req.restrito !== true) return res.status(403).json({ message: SO_RESTRITO });
    try {
        return res.json(openFinanceRepetidos.semHashes(await openFinanceRepetidos.analisar()));
    } catch (e) {
        return respostaErroOpenFinance(res, e, "conferir");
    }
};

// POST /contas_movimento/open_finance_repetidos/limpar
module.exports.limparOpenFinanceRepetidos = async function (req, res) {
    if (req.restrito !== true) return res.status(403).json({ message: SO_RESTRITO });
    try {
        const r = await openFinanceRepetidos.limpar();
        for (const conta of r.contas) {
            const desligados = conta.repetidos.filter((x) => x.desligado);
            if (!desligados.length) continue;
            await auditoria.registrar(req, {
                tabela: LOG.tabela, entidade: LOG.entidade, registroId: conta.codigo, acao: "A",
                antes: { open_finance_repetidos: `${desligados.length} cadastro(s) repetido(s) com o extrato ligado na TecnoSpeed` },
                depois: { open_finance_repetidos: `Extrato desligado na TecnoSpeed: ${desligados.map((x) => x.mascara).join(", ")}` },
                rotulos: { open_finance_repetidos: "Cadastros repetidos no Open Finance" },
                descricao: conta.nome,
            });
        }
        return res.json(openFinanceRepetidos.semHashes(r));
    } catch (e) {
        return respostaErroOpenFinance(res, e, "limpar");
    }
};

// Refazer a conexão do Open Finance (services/financeiro/open_finance_reconexao.js): só o acesso restrito
const openFinanceReconexao = require("../../services/financeiro/open_finance_reconexao");
const SO_RESTRITO_RECONEXAO = "Só o acesso restrito (equipe da MaestriaTech) pode refazer a conexão do Open Finance.";

// POST /contas_movimento/:id/open_finance/refazer
module.exports.refazerOpenFinance = async function (req, res) {
    if (req.restrito !== true) return res.status(403).json({ message: SO_RESTRITO_RECONEXAO });
    try {
        const id = helper.verificarDecodificarPk(req.params.id);
        const conta = await contasMovimento.findOne({ where: { codigo: id } });
        if (!conta) return res.status(404).json({ message: `Conta movimento ${id} não encontrada!` });
        if (conta.tipo_conta !== "B") return res.status(400).json({ message: "Apenas contas de movimento do tipo Bancária (B) usam o Open Finance." });

        const r = await openFinanceReconexao.refazer(id);

        // A conta volta a "aguardando a conexão": a rotina automática deixa de tentar o extrato e o vínculo é concluído
        // pelo conector (confirmar_open_finance), como na primeira habilitação. O hash continua o mesmo.
        const antes = paraLog(conta);
        await contasMovimento.update({ open_finance: false, openfinance_id: null }, { where: { codigo: id } });
        await conta.reload();
        const situacao = r.situacaoAnterior ? r.situacaoAnterior.toLowerCase().replace(/_/g, " ") : "não informada";
        await auditoria.registrar(req, {
            ...LOG, registroId: id, acao: "A",
            antes: { ...antes, open_finance_reconexao: `Situação na TecnoSpeed: ${situacao}${r.motivoAnterior ? ` (${r.motivoAnterior})` : ""}` },
            depois: { ...paraLog(conta), open_finance_reconexao: "Conexão revogada e novo link de autorização gerado" },
            rotulos: { ...LOG.rotulos, open_finance_reconexao: "Conexão do Open Finance" },
            descricao: conta.nome,
        });

        return res.json({
            success: true,
            openfinanceLink: r.openfinanceLink,
            accountHash: r.accountHash,
            openfinanceId: "",
            situacaoAnterior: r.situacaoAnterior || null,
            motivoAnterior: r.motivoAnterior || null,
            message: "Conexão revogada e novo link gerado (válido por 72 horas, uso único). O titular da conta deve abrir o link e concluir a autorização no banco; depois confirme a conexão.",
        });
    } catch (e) {
        if (e instanceof openFinanceReconexao.ErroReconexao) return res.status(e.status).json({ message: e.message });
        console.error("[Open Finance] Erro ao refazer a conexão:", e);
        return res.status(500).json({ message: "Não foi possível refazer a conexão do Open Finance.", error: e.message });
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
        if (!(await contaLiberada(req, helper.verificarDecodificarPk(req.params.id)))) return res.status(404).json({ message: NAO_LIBERADA });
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
        if (!(await contaLiberada(req, conta))) return res.status(404).json({ message: NAO_LIBERADA });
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
