const Op = require("sequelize").Op;
const Sequelize = require("sequelize");
const ContasReceber = require("../../models/financeiro/contas_receber");
const helper = require("../../utils/helper.util");
const filiais = require("../../utils/filiais_usuario");
const vencimentos = require("../../utils/vencimento");
const auditoria = require("../../utils/auditoria");
const bancoEmpresa = require("../../utils/banco_empresa");
const db_financeiro = require("../../databases/sq_financeiro");
const rateioServico = require("../../services/financeiro/rateio");
const contabilReceber = require("../../services/financeiro/baixa/receber_contabil");
const { compilar, sqlComValores, ErroFiltro } = require("../../utils/filtro_avancado");
const colunasGrid = require("../../utils/colunas_grid");
const filtrosReceber = require("./contas_receber_filtros");
const acrescimosListagem = require("../../services/financeiro/acrescimos_listagem");
const exclusaoBoleto = require("../../services/financeiro/cobranca_bancaria/exclusao");
const { sqlEmProtesto } = require("../../services/financeiro/titulo_situacoes");
const tarefasTitulo = require("../crm/oportunidade_tarefas");

/*
 * Financeiro > Contas a receber (ct_receb), refeita no SAX Web com as regras do SAX desktop
 * (FINANCEIRO/u_consultaReceber.pas e CADRECEBER.pas):
 *
 * Visibilidade (acessoRecebimentos): supervisor e acesso restrito veem tudo; os demais precisam da 102.01 e
 *   - sem 102.14 veem só os títulos em que são o vendedor; com 102.14 e sem 102.39, os dos vendedores do mesmo
 *     departamento; com 102.14 e 102.39, todos;
 *   - com 141.07 e 154.01 veem todos; só 141.07, os gerados por faturamento; só 154.01, os lançados à mão; sem as
 *     duas, nenhum;
 *   - com 142.04, os títulos já baixados nunca aparecem;
 *   - só as empresas liberadas em Colaboradores > Liberação de filial (utils/filiais_usuario.js).
 * Cadastro: documento, cliente, vendedor, tipo de recebimento, plano financeiro, valor, vencimento e competência
 *   (MM/AAAA) obrigatórios; centro de custo conforme o parâmetro da empresa CENTRO_CUSTO_OBRIGATORIO; série opcional;
 *   bloqueto (nosso número) sem repetição no mesmo banco/cedente; data de lançamento só com 102.13.
 *   Título baixado: só o histórico (142.01) e a competência (142.03). Título de faturamento: empresa só com o parâmetro
 *   ALTERAR_FILIAL_PAG_REC_FAT, cliente e vendedor fixos, valor só supervisor, documento/bloqueto/vencimento/plano/tipo/
 *   histórico com 141.01/.02/.03/.04/.05/.06. Agrupado em outro título, descontado ou de repasse: não é alterado.
 *   Troca do tipo de recebimento com boleto registrado no banco (chamado 52384): exige 102.34, a tela confirma (409
 *   confirmar_boleto, depois ?baixar_boleto=S), a baixa é pedida ao banco e os dados do boleto saem do título.
 *   A baixa (valor pago, data, caixa) só pelo serviço único (services/financeiro/baixa/, rota /baixa_titulos).
 * Exclusão (102.04): tudo ou nada; 409 com os títulos que impedem (baixado, agrupamento, faturamento não rejeitado,
 *   descontado, repasse, transação, cartão, lançamento de baixa) — o caminho é estornar a baixa. Título com boleto
 *   registrado no banco (chamado 52462): exige também 102.34, a tela confirma (409 confirmar_boleto, depois
 *   ?baixar_boleto=S) e a baixa é pedida ao banco antes de excluir (services/financeiro/cobranca_bancaria/exclusao.js).
 * Auditoria em ct_receb (utils/auditoria.js).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => bancoEmpresa.banco("financeiro");
const consultar = (sql, replacements) => db_financeiro.query(sql, { replacements, type: Sequelize.QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;

const CAMINHO = "Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas";
const PERMISSAO = {
  consultar: { codigo: "102.01", funcao: "102 - Geral &gt; Marcar Consultar (102.01)" },
  novo: { codigo: "102.02", funcao: "102 - Geral &gt; Marcar Novo (102.02)" },
  alterar: { codigo: "102.03", funcao: "102 - Geral &gt; Marcar Alterar (102.03)" },
  excluir: { codigo: "102.04", funcao: "102 - Geral &gt; Marcar Excluir (102.04)" },
  baixarBoleto: { codigo: "102.34", funcao: "102 - Geral &gt; Marcar Baixar Boleto Manualmente no Sistema do Banco (API) (102.34)" },
  lancamento: { codigo: "102.13", funcao: "102 - Geral &gt; Marcar Alterar data de lançamento (102.13)" },
  outrosVendedores: { codigo: "102.14", funcao: "102 - Geral &gt; Marcar Ver recebimentos de outros vend. mesmo Departamento (102.14)" },
  todosDepartamentos: { codigo: "102.39", funcao: "102 - Geral &gt; Marcar Ver recebimentos de outros vendedores de todos Departamentos (102.39)" },
  historicoBaixado: { codigo: "142.01", funcao: "142 - Baixados &gt; Marcar Alterar Histórico (142.01)" },
  competenciaBaixado: { codigo: "142.03", funcao: "142 - Baixados &gt; Marcar Alterar Competência (142.03)" },
  ocultarBaixados: { codigo: "142.04" },
  verFaturamento: { codigo: "141.07", funcao: "141 - Provenientes de faturamento &gt; Marcar Visualizar (141.07)" },
  verManuais: { codigo: "154.01", funcao: "154 - Cadastrados manualmente &gt; Marcar Visualizar (154.01)" },
};
// Campos de título de faturamento liberados por função do 141 (Provenientes de faturamento)
const PERMISSAO_FATURAMENTO = {
  documento: { codigo: "141.01", funcao: "141 - Provenientes de faturamento &gt; Marcar Alterar Documento (141.01)" },
  num_bloqueto: { codigo: "141.02", funcao: "141 - Provenientes de faturamento &gt; Marcar Alterar Bloqueto (141.02)" },
  vencimento: { codigo: "141.03", funcao: "141 - Provenientes de faturamento &gt; Marcar Alterar Vencimento (141.03)" },
  plano_financeiro: { codigo: "141.04", funcao: "141 - Provenientes de faturamento &gt; Marcar Alterar Plano de contas (141.04)" },
  tipo_recebimento: { codigo: "141.05", funcao: "141 - Provenientes de faturamento &gt; Marcar Alterar Tipo de Recebimento (141.05)" },
  historico: { codigo: "141.06", funcao: "141 - Provenientes de faturamento &gt; Marcar Alterar Histórico (141.06)" },
};

const caminhoDe = (p) => `${CAMINHO} &gt; ${p.funcao}`;
const avisoPermissao = (acao, p) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminhoDe(p)}</small>`;
function semPermissao(res, acao, p) {
  return res.status(403).json({ message: avisoPermissao(acao, p), permissao: p.codigo });
}
const pode = (req, p) => (req.supervisor === "S" || req.restrito ? true : helper.verificarPermissao(p.codigo, req.userId));

// Rótulos do log de auditoria (mesmos nomes da tela)
const LOG = {
  tabela: "ct_receb",
  entidade: "Conta a receber",
  rotulos: {
    filial: "Empresa", documento: "Documento", cliente: "Cliente", vendedor: "Vendedor", valor: "Valor", vencimento: "Vencimento",
    historico: "Histórico", plano_financeiro: "Plano financeiro", centro_custo: "Centro de custo", serie: "Série", parcela: "Parcela",
    tipo_recebimento: "Tipo de recebimento", competencia: "Competência", data_lancamento: "Lançamento", num_bloqueto: "Bloqueto",
    desconto: "Desconto", juros: "Juros", acrescimo: "Acréscimo", id_projeto: "Projeto", id_atividade: "Atividade",
    desconto_pontualidade: "Desconto de pontualidade", prazo_pontualidade: "Prazo do desconto de pontualidade (dias)",
    provisao: "Provisão", chave_mvto: "Faturamento", valor_pago: "Valor recebido", data_pagamento: "Data do recebimento",
  },
  ignorar: ["agrup_destino", "agrup_origem", "parcela_id", "impres_duplic", "impresso", "em_remessa", "parcial", "multa", "caucao", "cartorio"],
};

// Campos que a tela grava (o resto do título — parcela de contrato, agrupamento, remessa, baixa — não é alterado pelo cadastro)
const EDITAVEIS = ["filial", "documento", "cliente", "vendedor", "valor", "vencimento", "historico", "plano_financeiro", "centro_custo",
  "serie", "tipo_recebimento", "competencia", "data_lancamento", "num_bloqueto", "desconto", "juros", "acrescimo", "id_projeto",
  "id_atividade", "desconto_pontualidade", "prazo_pontualidade", "provisao"];
// Na inclusão também valem o vínculo com a nota (rotinas como a conciliação do extrato) e a parcela
const SO_NA_INCLUSAO = ["chave_mvto", "parcela"];

const dataOuVazio = (valor) => {
  const t = valor instanceof Date
    ? (Number.isNaN(valor.getTime()) ? "" : valor.toISOString().slice(0, 10)) // conexão do financeiro em UTC: a data vem à meia-noite UTC
    : String(valor || "").substring(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > "1900-01-01" && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) ? t : "";
};
const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

/** Histórico do título (BLOB gravado em latin1 pelo desktop). */
function textoHistorico(valor) {
  if (!valor) return "";
  if (Buffer.isBuffer(valor)) return valor.toString("latin1");
  if (valor.type === "Buffer" && Array.isArray(valor.data)) return Buffer.from(valor.data).toString("latin1");
  return String(valor);
}
/** Texto para gravar no BLOB lido em latin1 pelo desktop. */
const historicoParaGravar = (t) => (t === null || t === undefined ? null : Buffer.from(String(t), "latin1"));

/** Competência no formato do desktop (MM/AAAA). Aceita MM/AAAA, MMAAAA e AAAA-MM. Devolve "" se inválida. */
function competenciaDesktop(valor) {
  const t = String(valor ?? "").trim();
  let m = t.match(/^(\d{2})\/?(\d{4})$/);
  if (m) return Number(m[1]) >= 1 && Number(m[1]) <= 12 ? `${m[1]}/${m[2]}` : "";
  m = t.match(/^(\d{4})-(\d{2})(-\d{2})?$/);
  if (m) return Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[2]}/${m[1]}` : "";
  return "";
}

const baixado = (t) => n(t.valor_pago ?? t.VALOR_PAGO) > 0 || !!dataOuVazio(t.data_pagamento ?? t.DATA_PGTO);

/**
 * Situação do título para a tela: recebido, agrupado, perdido, cartorio, caucao, descontado, vencido, vence_hoje ou aberto.
 * Descontado no banco (DATA_DESCONTO preenchida, como a situação "DESCONTADO" da consulta do desktop) vem antes de
 * vencido/a vencer; o recebido continua "Recebido" (chamado 52469).
 */
function situacaoDe(t) {
  if (baixado(t)) return "recebido";
  if (n(t.agrup_destino ?? t.AGRUP_DESTINO) > 0) return "agrupado";
  if (dataOuVazio(t.inadimplencia ?? t.INADIMPLENCIA)) return "perdido";
  if (dataOuVazio(t.cartorio ?? t.CARTORIO)) return "cartorio";
  if (dataOuVazio(t.caucao ?? t.CAUCAO)) return "caucao";
  if (dataOuVazio(t.data_desconto ?? t.DATA_DESCONTO)) return "descontado";
  const venc = dataOuVazio(t.vencimento ?? t.VENCIMENTO);
  if (venc && venc < hoje()) return "vencido";
  if (venc && venc === hoje()) return "vence_hoje";
  return "aberto";
}

// ---------- Visibilidade ----------

/**
 * Regra de acesso aos títulos (vale para a tela, a prévia, as ações, a baixa, a análise do CRM e os resumos de cliente
 * e de empresa). Devolve { permitido, todos, restritoAoProprio, vendedores (null = todos | [códigos] do departamento),
 * origem ('todos' | 'faturamento' | 'manuais' | 'nenhum'), ocultarBaixados, usuario }.
 */
async function acessoRecebimentos(req) {
  const usuario = Number(req.userId) || 0;
  if (req.supervisor === "S" || req.restrito) {
    return { permitido: true, todos: true, restritoAoProprio: false, vendedores: null, origem: "todos", ocultarBaixados: false, usuario };
  }
  if (req._acessoRecebimentos) return req._acessoRecebimentos;
  const [base, outros, todosDep, verNf, verManuais, ocultarBaixados] = await Promise.all([
    helper.verificarPermissao(PERMISSAO.consultar.codigo, usuario),
    helper.verificarPermissao(PERMISSAO.outrosVendedores.codigo, usuario),
    helper.verificarPermissao(PERMISSAO.todosDepartamentos.codigo, usuario),
    helper.verificarPermissao(PERMISSAO.verFaturamento.codigo, usuario),
    helper.verificarPermissao(PERMISSAO.verManuais.codigo, usuario),
    helper.verificarPermissao(PERMISSAO.ocultarBaixados.codigo, usuario),
  ]);
  let vendedores = null;
  if (outros && !todosDep) {
    // Mesmo departamento do usuário (cad_vend.DEPARTAMENTO_ID; sem departamento = os também sem departamento)
    const linhas = await consultar(`SELECT v.CODIGO c FROM ${PUB()}.cad_vend v
      WHERE IFNULL(v.DEPARTAMENTO_ID, 0) = (SELECT IFNULL(u.DEPARTAMENTO_ID, 0) FROM ${PUB()}.cad_vend u WHERE u.CODIGO = :usuario)`, { usuario }).catch(() => []);
    vendedores = [...new Set([usuario, ...linhas.map((l) => Number(l.c))])];
  }
  const acesso = {
    permitido: !!base,
    todos: false,
    restritoAoProprio: !outros,
    vendedores: outros ? vendedores : [usuario],
    origem: verNf && verManuais ? "todos" : verNf ? "faturamento" : verManuais ? "manuais" : "nenhum",
    ocultarBaixados: !!ocultarBaixados,
    usuario,
  };
  req._acessoRecebimentos = acesso;
  return acesso;
}

/** Condição SQL (começando com " AND ") da visibilidade para um apelido de ct_receb (ex.: "cr"). */
function condicaoAcesso(acesso, apelido = "ct_receb") {
  if (!acesso || acesso.todos) return "";
  if (!acesso.permitido) return " AND 1 = 0";
  const partes = [];
  if (acesso.vendedores) partes.push(acesso.vendedores.length ? `${apelido}.VENDEDOR IN (${acesso.vendedores.map(Number).join(",")})` : "1 = 0");
  if (acesso.origem === "faturamento") partes.push(`${apelido}.CHAVE_MVTO <> 0`);
  else if (acesso.origem === "manuais") partes.push(`${apelido}.CHAVE_MVTO = 0`);
  else if (acesso.origem === "nenhum") partes.push("1 = 0");
  if (acesso.ocultarBaixados) partes.push(`IFNULL(${apelido}.VALOR_PAGO, 0) <= 0 AND (${apelido}.DATA_PGTO IS NULL OR ${apelido}.DATA_PGTO <= '1900-01-01')`);
  return partes.length ? ` AND ${partes.join(" AND ")}` : "";
}

/** O título (linha com VENDEDOR/CHAVE_MVTO/VALOR_PAGO/DATA_PGTO, em minúsculas ou maiúsculas) é visível para o acesso? */
function tituloLiberado(acesso, t) {
  if (!acesso || acesso.todos) return true;
  if (!acesso.permitido) return false;
  const vendedor = Number(t.vendedor ?? t.VENDEDOR) || 0;
  const nota = n(t.chave_mvto ?? t.CHAVE_MVTO);
  if (acesso.vendedores && !acesso.vendedores.includes(vendedor)) return false;
  if (acesso.origem === "nenhum" || (acesso.origem === "faturamento" && !nota) || (acesso.origem === "manuais" && nota)) return false;
  if (acesso.ocultarBaixados && baixado(t)) return false;
  return true;
}

/** Mensagem do 403 de quem não tem a 102.01. */
const avisoConsultar = () => avisoPermissao("consultar o contas a receber", PERMISSAO.consultar);

/** Lê o título da rota respeitando empresa e visibilidade (null com a resposta já enviada). */
async function tituloDaRota(req, res) {
  const acesso = await acessoRecebimentos(req);
  if (!acesso.permitido) { res.status(403).json({ message: avisoConsultar(), permissao: PERMISSAO.consultar.codigo }); return null; }
  const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
  const t = codigo ? await ContasReceber.findOne({ where: { codigo }, raw: true }) : null;
  if (!t || !(await filiais.liberada(req, t.filial)) || !tituloLiberado(acesso, t)) {
    res.status(404).json({ message: "Título a receber não encontrado." });
    return null;
  }
  return t;
}

// ---------- Parâmetros ----------

async function parametroSistema(coluna) {
  const [p] = await consultar(`SELECT ${coluna} v FROM ${PRI()}.parametros LIMIT 1`).catch(() => [null]);
  return p ? String(p.v || "").toUpperCase() : "";
}
async function parametroEmpresa(filial, coluna) {
  const [e] = await consultar(`SELECT ${coluna} v FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial }).catch(() => [null]);
  return e ? String(e.v || "").toUpperCase() : "";
}

// ---------- Listagem ----------

const SEM_RECEBIMENTO = "(IFNULL(ct_receb.VALOR_PAGO, 0) <= 0 AND (ct_receb.DATA_PGTO IS NULL OR ct_receb.DATA_PGTO <= '1900-01-01'))";
const RECEBIDO = "(IFNULL(ct_receb.VALOR_PAGO, 0) > 0 OR ct_receb.DATA_PGTO > '1900-01-01')";
const SEM_DATA = (c) => `(ct_receb.${c} IS NULL OR ct_receb.${c} <= '1900-01-01')`;
const AVISO_SEM_EMPRESA = "Seu usuário não tem empresa liberada, por isso nenhum título aparece. Peça a um supervisor para liberar as empresas em Cadastros > Colaboradores > Liberação de filial.";
const ORDEM_FIXA = {
  codigo: "CODIGO", documento: "DOCUMENTO", parcela: "PARCELA", num_bloqueto: "NUM_BLOQUETO", vencimento: "VENCIMENTO", valor: "VALOR",
  data_lancamento: "DATA_LANCAMENTO", data_pagamento: "DATA_PGTO", filial: "FILIAL", situacao: "DATA_PGTO", data_desconto: "DATA_DESCONTO",
};

/** Dados de apoio de uma página de títulos: clientes, empresas, vendedores e notas. */
async function complementos(lista) {
  const ids = (campo) => [...new Set(lista.map((t) => n(t[campo])).filter((v) => v > 0))];
  const [clientes, empresas, vendedores, notas] = await Promise.all([
    ids("cliente").length ? consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido, TRIM(CPF) cpf, TRIM(CIDADE) cidade, TRIM(ESTADO) estado,
      TRIM(CELULAR) celular, TRIM(TELEFONE_COM) telefone, TRIM(EMAIL) email FROM ${PUB()}.cad_clie WHERE CODIGO IN (:l)`, { l: ids("cliente") }) : [],
    ids("filial").length ? consultar(`SELECT FILIAL codigo, TRIM(NOME_REDUZ) nome_reduz, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(RAZAO_SOCIAL) razao_social FROM ${PRI()}.empresas WHERE FILIAL IN (:l)`, { l: ids("filial") }) : [],
    ids("vendedor").length ? consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome FROM ${PUB()}.cad_vend WHERE CODIGO IN (:l)`, { l: ids("vendedor") }) : [],
    ids("chave_mvto").length ? consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, TRIM(s.NOME) serie, nf.SITUACAO_NFE situacao_nfe FROM ${PRI()}.cad_nf nf
      LEFT JOIN ${PRI()}.series s ON s.CODIGO = nf.SERIE WHERE nf.CODIGO IN (:l)`, { l: ids("chave_mvto") }) : [],
  ]);
  const mapa = (l) => new Map(l.map((x) => [Number(x.codigo), x]));
  return { clientes: mapa(clientes), empresas: mapa(empresas), vendedores: mapa(vendedores), notas: mapa(notas) };
}

function formatarTitulo(t, c) {
  const cli = c.clientes.get(n(t.cliente)) || null;
  const emp = c.empresas.get(n(t.filial)) || null;
  const nf = c.notas.get(n(t.chave_mvto)) || null;
  const vend = c.vendedores.get(n(t.vendedor)) || null;
  const extras = {};
  Object.keys(t).filter((k) => k.startsWith("col_")).forEach((k) => (extras[k] = t[k]));
  return {
    codigo: helper.verificarCodificarPk(t.codigo),
    filial: { codigo: t.filial, nome_reduz: emp ? emp.nome_reduz : "" },
    empresa: emp ? `${t.filial} - ${emp.nome_fantasia || emp.nome_reduz || emp.razao_social || ""}` : String(t.filial || ""),
    documento: t.documento,
    parcela: n(t.parcela),
    num_bloqueto: t.num_bloqueto,
    cliente: { codigo: t.cliente, nome: cli ? cli.nome : "", apelido: cli ? cli.apelido : "", cpf: cli ? cli.cpf : "", cidade: cli ? cli.cidade : "",
      estado: cli ? cli.estado : "", celular: cli ? cli.celular : "", telefone: cli ? cli.telefone : "", email: cli ? cli.email : "" },
    cliente_codigo: t.cliente,
    cliente_nome: cli ? cli.nome : "",
    vendedor: { codigo: t.vendedor, nome: vend ? vend.nome : "" },
    valor: r2(t.valor), valor_pago: r2(t.valor_pago), desconto: r2(t.desconto), juros: r2(t.juros), acrescimo: r2(t.acrescimo),
    vencimento: dataOuVazio(t.vencimento) || null,
    data_lancamento: dataOuVazio(t.data_lancamento) || null,
    data_pagamento: dataOuVazio(t.data_pagamento) || null,
    competencia: competenciaDesktop(t.competencia) || t.competencia || "",
    caucao: dataOuVazio(t.caucao) || null,
    cartorio: dataOuVazio(t.cartorio) || null,
    protesto: dataOuVazio(t.protesto) || null,
    perdido: dataOuVazio(t.inadimplencia) || null,
    centro_custo: t.centro_custo,
    plano_financeiro: t.plano_financeiro,
    tipo_recebimento: t.tipo_recebimento,
    id_atividade: t.id_atividade,
    serie: t.serie,
    agrup_origem: n(t.agrup_origem), agrup_destino: n(t.agrup_destino),
    cad_nf: n(t.chave_mvto) || null,
    numero_nf: nf ? nf.numero : null,
    serie_nf: nf ? nf.serie : null,
    linha_digitavel: t.linha_digitavel || "",
    data_desconto: dataOuVazio(t.data_desconto) || null,
    situacao: situacaoDe(t),
    baixado: baixado(t),
    ...extras,
  };
}

/** GET /contas_receber/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosReceber.catalogo(req, res);

/**
 * Condições dos filtros da listagem (barra, visibilidade e filtro avançado) sobre ct_receb, para o model ContasReceber.
 * Usada pela listagem e pela alteração dinâmica (contas_receber_alteracao.js, "todos os filtrados").
 * Devolve { where, aviso } ou { erro: { status, message, erros } } (empresa não liberada: 403; avançado inválido: 422).
 */
async function montarFiltros(req, q, acesso) {
  const condicoes = [];
  const where = { [Op.and]: condicoes };
  const literal = (sql) => condicoes.push(Sequelize.literal(sql));
  const escapar = (v) => db_financeiro.escape(v);
  let aviso = null;

  // Situação (desktop: pendente = sem valor recebido e fora de perdido/caução/cartório)
  switch (q.situacao || "pendentes") {
    case "todos": break;
    case "recebidos": literal(RECEBIDO); break;
    case "caucao": literal("ct_receb.CAUCAO > '1900-01-01'"); break;
    case "cartorio": literal("ct_receb.CARTORIO > '1900-01-01'"); break;
    case "perdidos": literal("ct_receb.INADIMPLENCIA > '1900-01-01'"); break;
    default: literal(`${SEM_RECEBIMENTO} AND ${SEM_DATA("INADIMPLENCIA")} AND ${SEM_DATA("CAUCAO")} AND ${SEM_DATA("CARTORIO")}`);
  }

  // Agrupamento (desktop): gerado = não agrupado em outro título; originadores = agrupados/desmembrados
  if (q.agrupamento === "gerado") literal("IFNULL(ct_receb.AGRUP_DESTINO, 0) = 0");
  else if (q.agrupamento === "originadores") literal("ct_receb.AGRUP_DESTINO > 0");

  // Período por tipo de data
  if (q.data_inicial || q.data_final) {
    const coluna = q.tipo_data === "lancamento" ? "DATA_LANCAMENTO" : (q.tipo_data === "pagamento" || q.tipo_data === "recebido" || q.tipo_data === "recebimento") ? "DATA_PGTO" : "VENCIMENTO";
    if (dataOuVazio(q.data_inicial)) literal(`ct_receb.${coluna} >= ${escapar(dataOuVazio(q.data_inicial))}`);
    if (dataOuVazio(q.data_final)) literal(`ct_receb.${coluna} <= ${escapar(dataOuVazio(q.data_final))}`);
  }

  // Empresas liberadas (pedir outra responde 403)
  const idsFiliais = await filiais.permitidas(req);
  if (q.filial !== undefined && q.filial !== "") {
    if (!(await filiais.liberada(req, q.filial))) return { erro: { status: 403, message: "Esta empresa não está liberada para você." } };
    condicoes.push({ filial: n(q.filial) });
  } else if (idsFiliais !== null) {
    condicoes.push({ filial: { [Op.in]: idsFiliais.length ? idsFiliais : [-1] } });
    if (!idsFiliais.length) aviso = AVISO_SEM_EMPRESA;
  }

  const inteiro = (v) => (v !== undefined && v !== "" && /^\d+$/.test(String(helper.verificarDecodificarPk(v))) ? Number(helper.verificarDecodificarPk(v)) : null);
  // Só estes títulos (os marcados na tela): lista de códigos separados por vírgula
  if (q.codigos !== undefined && q.codigos !== "") {
    const codigos = String(q.codigos).split(",").map((c) => Number(helper.verificarDecodificarPk(c.trim()))).filter((c) => Number.isInteger(c) && c > 0);
    condicoes.push({ codigo: { [Op.in]: codigos.length ? codigos : [-1] } });
  }
  if (inteiro(q.cliente) !== null) condicoes.push({ cliente: inteiro(q.cliente) });
  if (inteiro(q.tipo_recebimento) !== null) condicoes.push({ tipo_recebimento: inteiro(q.tipo_recebimento) });
  if (inteiro(q.plano_financeiro) !== null) condicoes.push({ plano_financeiro: inteiro(q.plano_financeiro) });
  if (inteiro(q.centro_custo) !== null) condicoes.push({ centro_custo: inteiro(q.centro_custo) });
  if (inteiro(q.projeto ?? q.id_projeto) !== null) condicoes.push({ id_projeto: inteiro(q.projeto ?? q.id_projeto) });
  if (inteiro(q.id_atividade) !== null) condicoes.push({ id_atividade: inteiro(q.id_atividade) });
  if (inteiro(q.agrup_destino) !== null) condicoes.push({ agrup_destino: inteiro(q.agrup_destino) });
  if (inteiro(q.chave_mvto) !== null) condicoes.push({ chave_mvto: inteiro(q.chave_mvto) });
  if (q.competencia && competenciaDesktop(q.competencia)) condicoes.push({ competencia: competenciaDesktop(q.competencia) });
  // Vendedor do título ou um dos vendedores da nota (desktop: vend_nf)
  if (inteiro(q.vendedor) !== null) {
    const v = inteiro(q.vendedor);
    literal(`(ct_receb.VENDEDOR = ${v} OR (ct_receb.CHAVE_MVTO > 0 AND ${v} IN (SELECT vn.VENDEDOR FROM ${PRI()}.vend_nf vn WHERE vn.COD_NF = ct_receb.CHAVE_MVTO)))`);
  }

  // Planos financeiros que não entram no resultado (plano_financeiro.TOTAL_RESULT <> 'S'): a listagem mostra todos,
  // como a consulta do desktop (RECEBER.pas). Quem precisa só dos que entram no resultado (painéis) pede incluir_transferencias=N
  if (q.incluir_transferencias === "N") {
    literal(`ct_receb.CENTRO_CUSTO NOT IN (SELECT CODIGO FROM ${PRI()}.plano_financeiro WHERE TOTAL_RESULT <> 'S')`);
  }

  // Busca: código terminado em . , + - * " ; senão documento, bloqueto, cliente (nome, apelido, CPF/CNPJ), histórico e valor
  const texto = String(q.texto || "").trim();
  if (texto) {
    if (['"', ",", ".", "+", "-", "*"].includes(texto.slice(-1)) && /^\d+$/.test(texto.slice(0, -1))) {
      condicoes.push({ codigo: Number(helper.verificarDecodificarPk(texto.slice(0, -1))) });
    } else {
      const termo = escapar(`%${texto}%`);
      const partes = [`ct_receb.DOCUMENTO LIKE ${termo}`, `ct_receb.NUM_BLOQUETO LIKE ${termo}`,
        `CONVERT(CAST(ct_receb.HISTORICO AS CHAR CHARACTER SET latin1) USING utf8) LIKE ${termo}`,
        `ct_receb.CLIENTE IN (SELECT c.CODIGO FROM ${PUB()}.cad_clie c WHERE c.NOME LIKE ${termo} OR c.APELIDO LIKE ${termo}${texto.replace(/\D/g, "").length >= 5 ? ` OR REPLACE(REPLACE(REPLACE(c.CPF, '.', ''), '-', ''), '/', '') LIKE ${escapar(`%${texto.replace(/\D/g, "")}%`)}` : ""})`];
      if (/^\d+$/.test(texto)) partes.push(`ct_receb.CODIGO = ${Number(texto)}`);
      const valor = texto.replace(/^R\$\s*/i, "");
      if (/^\d{1,3}(\.\d{3})*,\d{2}$|^\d+,\d{2}$/.test(valor)) partes.push(`ct_receb.VALOR = ${Number(valor.replace(/\./g, "").replace(",", "."))}`);
      literal(`(${partes.join(" OR ")})`);
    }
  }

  // Visibilidade (aplicada por último para não ser contornada pelos filtros)
  const regra = condicaoAcesso(acesso, "ct_receb").replace(/^ AND /, "");
  if (regra) literal(regra);

  // Filtro avançado (JSON)
  if (q.avancado) {
    try {
      const compilado = compilar(q.avancado, filtrosReceber.campos(), { permitido: await filtrosReceber.permitido(req) });
      if (compilado.sql) literal(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
    } catch (erro) {
      if (erro instanceof ErroFiltro) return { erro: { status: 422, message: erro.message, erros: [erro.message] } };
      throw erro;
    }
  }
  return { where, aviso };
}

/** Ordenação pelos campos fixos da listagem (sem as colunas escolhidas), com o código como desempate. */
function ordemFixa(campo, direcao) {
  const coluna = campo === "cliente" ? `(SELECT c.NOME FROM ${PUB()}.cad_clie c WHERE c.CODIGO = ct_receb.CLIENTE)` : `ct_receb.${ORDEM_FIXA[campo] || "VENCIMENTO"}`;
  return [[Sequelize.literal(coluna), direcao], [Sequelize.literal("ct_receb.CODIGO"), direcao]];
}

module.exports.index = async function (req, res) {
  try {
    const acesso = await acessoRecebimentos(req);
    if (!acesso.permitido) return res.status(403).json({ message: avisoConsultar(), permissao: PERMISSAO.consultar.codigo });

    const q = req.query;
    const offset = q.offset === undefined ? 0 : parseInt(q.offset, 10) || 0;
    const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
    let campo = "vencimento";
    let ordem = "asc";
    if (q.ordem) {
      try {
        const o = JSON.parse(q.ordem);
        const item = Array.isArray(o) ? o[0] : o;
        if (item && item.campo) campo = String(item.campo);
        if (item && item.ordem) ordem = String(item.ordem);
      } catch (e) { /* ordem inválida: mantém a padrão */ }
    }

    const filtros = await montarFiltros(req, q, acesso);
    if (filtros.erro) return res.status(filtros.erro.status).json({ message: filtros.erro.message, erros: filtros.erro.erros });
    const { where, aviso } = filtros;
    if (q.somente_total === "1") return res.json({ total: await ContasReceber.count({ where }), aviso });

    const catalogoColunas = filtrosReceber.colunas();
    const extras = q.colunas ? colunasGrid.colunasValidas(catalogoColunas, q.colunas).filter((c) => catalogoColunas[c].sql) : [];
    const direcao = String(ordem).toLowerCase() === "desc" ? "DESC" : "ASC";
    const ordenacao = extras.includes(campo) ? [[Sequelize.literal(`\`col_${campo}\``), direcao], [Sequelize.literal("ct_receb.CODIGO"), direcao]] : ordemFixa(campo, direcao);

    const opcoes = {
      where, order: ordenacao, raw: true,
      attributes: { include: [[Sequelize.literal("ct_receb.INADIMPLENCIA"), "inadimplencia"], [Sequelize.literal("ct_receb.LINHA_DIGITAVEL"), "linha_digitavel"],
        [Sequelize.literal("ct_receb.DATA_DESCONTO"), "data_desconto"],
        [Sequelize.literal(`IF(${sqlEmProtesto()}, ct_receb.DATA_PROTESTO_ENT, NULL)`), "protesto"],
        ...extras.map((c) => [Sequelize.literal(catalogoColunas[c].sql), `col_${c}`])] },
    };
    if (limit !== -1) { opcoes.offset = offset; opcoes.limit = limit > 0 ? limit : 100; }

    const [linhas, total, soma] = await Promise.all([ContasReceber.findAll(opcoes), ContasReceber.count({ where }), ContasReceber.sum("valor", { where })]);
    // Acréscimo (juros + multa até hoje) de cada título para o totalizador "com acréscimos" dos selecionados (RECEBER.pas)
    const acrescimos = await acrescimosListagem.calcular(linhas, "tipo_recebimento");
    // Cobrança registrada pelo SAX Web: situação do boleto no banco de cada título (só quando a empresa a usa)
    const cobrancaFiltros = require("./cobranca_filtros");
    const cobrancaRegistrada = await cobrancaFiltros.cobrancaRegistradaEmUso();
    // Moeda e índice financeiro: o "Mais ações" mostra a atualização monetária e as ações de índice só quando valem
    const [comp, bancos, marcas] = await Promise.all([complementos(linhas), cobrancaRegistrada ? cobrancaFiltros.boletosNoBanco(linhas.map((t) => t.codigo)) : new Map(),
      require("../../services/financeiro/indice_titulo").marcas("R", linhas.map((t) => t.codigo))]);
    res.json({
      total,
      soma_valor: r2(soma),
      data: linhas.map((t, i) => ({
        ...formatarTitulo(t, comp),
        acrescimos: acrescimos[i],
        ...(marcas.titulos.get(Number(t.codigo)) || {}),
        ...(cobrancaRegistrada ? { boleto_banco: cobrancaFiltros.boletoBanco(bancos.get(Number(t.codigo))) } : {}),
      })),
      aviso,
      cobranca_registrada: cobrancaRegistrada,
      usa_indice: marcas.usa_indice,
      // Parâmetro do sistema EXIBIR_NOME_CLI_FOR: R = razão social (nome) em destaque, F = nome fantasia (apelido)
      nome_exibido: (await parametroSistema("EXIBIR_NOME_CLI_FOR")) === "F" ? "F" : "R",
    });
  } catch (error) {
    console.error("Erro ao buscar Contas a Receber:", error);
    res.status(500).json({ message: "Erro ao carregar o contas a receber." });
  }
};

// ---------- Leitura ----------

/** Campos que o usuário não pode alterar neste título: { campo: motivo }. Mais o bloqueio total (motivo) ou null. */
async function travasDeEdicao(req, t) {
  const travas = {};
  let bloqueio = null;
  if (n(t.agrup_destino) > 0) bloqueio = "Este título foi agrupado/desmembrado em outro e não pode ser alterado.";
  else if (n(t.CONTA_DESCONTO ?? t.conta_desconto) > 0 && baixado(t)) bloqueio = "Título descontado e baixado não pode ser alterado.";
  else if (n(t.REPASSE_FINANCEIRO_PROJETOS_ID ?? t.repasse) > 0) bloqueio = "Título vinculado a um repasse financeiro de projeto não pode ser alterado.";
  if (bloqueio) return { bloqueio, travas };

  if (!(await pode(req, PERMISSAO.lancamento))) travas.data_lancamento = { motivo: avisoPermissao("alterar a data de lançamento", PERMISSAO.lancamento), permissao: PERMISSAO.lancamento.codigo };

  if (baixado(t)) {
    const fixo = "O título já foi recebido: estorne a baixa para alterar este campo.";
    for (const c of EDITAVEIS) if (!["historico", "competencia", "data_lancamento"].includes(c)) travas[c] = { motivo: fixo };
    if (!(await pode(req, PERMISSAO.historicoBaixado))) travas.historico = { motivo: avisoPermissao("alterar o histórico de títulos baixados", PERMISSAO.historicoBaixado), permissao: PERMISSAO.historicoBaixado.codigo };
    if (!(await pode(req, PERMISSAO.competenciaBaixado))) travas.competencia = { motivo: avisoPermissao("alterar a competência de títulos baixados", PERMISSAO.competenciaBaixado), permissao: PERMISSAO.competenciaBaixado.codigo };
    return { bloqueio: null, travas };
  }

  if (n(t.CONTA_DESCONTO ?? t.conta_desconto) > 0) {
    const fixo = "Título descontado no banco: este campo não é alterado.";
    ["filial", "cliente", "documento", "num_bloqueto", "serie", "valor", "acrescimo", "plano_financeiro", "vendedor", "tipo_recebimento"].forEach((c) => (travas[c] = { motivo: fixo }));
  }
  if (n(t.chave_mvto) > 0) {
    const daNota = "Vem do faturamento de origem e não é alterado aqui.";
    if ((await parametroSistema("ALTERAR_FILIAL_PAG_REC_FAT")) !== "S") travas.filial = { motivo: 'A empresa de um título gerado por faturamento não é alterada (parâmetro do sistema "Alterar a empresa de títulos de faturamento").' };
    travas.cliente = { motivo: daNota };
    travas.vendedor = { motivo: daNota };
    if (!(req.supervisor === "S" || req.restrito)) travas.valor = { motivo: "O valor de um título gerado por faturamento só é alterado por um supervisor." };
    for (const [c, p] of Object.entries(PERMISSAO_FATURAMENTO)) {
      if (!(await pode(req, p))) travas[c] = { motivo: avisoPermissao(`alterar este campo em títulos gerados por faturamento`, p), permissao: p.codigo };
    }
  }
  return { bloqueio: null, travas };
}

module.exports.read = async function (req, res) {
  try {
    const t = await tituloDaRota(req, res);
    if (!t) return;
    const [extra] = await consultar(`SELECT CONTA_DESCONTO conta_desconto, DATA_DESCONTO data_desconto, REPASSE_FINANCEIRO_PROJETOS_ID repasse, INADIMPLENCIA inadimplencia, LINHA_DIGITAVEL linha_digitavel,
        PROVISAO provisao, RECEBIMENTO_ANTECIPADO antecipado, DATA_PROTESTO_ENT protesto, EM_REMESSA em_remessa, IMPRESSO impresso
      FROM ${FIN()}.ct_receb WHERE CODIGO = :codigo`, { codigo: t.codigo });
    const titulo = { ...t, ...(extra || {}) };
    const [[filial], [cliente], [vendedor], [serie], [tipo], [plano], [centro], [projeto], [atividade], [nota]] = await Promise.all([
      consultar(`SELECT FILIAL codigo, TRIM(NOME_REDUZ) nome_reduz, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(RAZAO_SOCIAL) razao_social FROM ${PRI()}.empresas WHERE FILIAL = :v`, { v: t.filial }),
      t.cliente ? consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido, TRIM(CPF) cpf, TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CELULAR) celular, TRIM(TELEFONE_COM) telefone, TRIM(EMAIL) email FROM ${PUB()}.cad_clie WHERE CODIGO = :v`, { v: t.cliente }) : [null],
      t.vendedor ? consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido FROM ${PUB()}.cad_vend WHERE CODIGO = :v`, { v: t.vendedor }) : [null],
      t.serie ? consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL filial FROM ${PRI()}.series WHERE CODIGO = :v`, { v: t.serie }) : [null],
      t.tipo_recebimento ? consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${FIN()}.tip_rece WHERE CODIGO = :v`, { v: t.tipo_recebimento }) : [null],
      t.plano_financeiro ? consultar(`SELECT CODIGO codigo, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) nome, TRIM(COD_CONTABIL) cod_contabil FROM ${PRI()}.plano_financeiro WHERE CODIGO = :v`, { v: t.plano_financeiro }).catch(() => [null]) : [null],
      t.centro_custo ? consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.centro_custo WHERE CODIGO = :v`, { v: t.centro_custo }) : [null],
      t.id_projeto ? consultar(`SELECT ID_PROJETO id_projeto, TRIM(DESCRICAO) descricao FROM ${PUB()}.projeto WHERE ID_PROJETO = :v`, { v: t.id_projeto }) : [null],
      t.id_atividade ? consultar(`SELECT ID_ATIVIDADE id_atividade, TRIM(DESCRICAO) descricao FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :v`, { v: t.id_atividade }).catch(() => [null]) : [null],
      n(t.chave_mvto) ? consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero_nf, nf.DATA_EMISSAO data_emissao, TRIM(s.NOME) serie, nf.SITUACAO_NFE situacao_nfe FROM ${PRI()}.cad_nf nf
        LEFT JOIN ${PRI()}.series s ON s.CODIGO = nf.SERIE WHERE nf.CODIGO = :v`, { v: t.chave_mvto }) : [null],
    ]);
    const edicao = await travasDeEdicao(req, titulo);
    res.json({
      ...t,
      codigo: helper.verificarCodificarPk(t.codigo),
      historico: textoHistorico(t.historico),
      competencia: competenciaDesktop(t.competencia) || t.competencia || "",
      vencimento: dataOuVazio(t.vencimento) || null,
      data_lancamento: dataOuVazio(t.data_lancamento) || null,
      data_pagamento: dataOuVazio(t.data_pagamento) || null,
      caucao: dataOuVazio(t.caucao) || null,
      cartorio: dataOuVazio(t.cartorio) || null,
      inadimplencia: dataOuVazio(titulo.inadimplencia) || null,
      provisao: titulo.provisao === "S",
      antecipado: titulo.antecipado === "S",
      linha_digitavel: titulo.linha_digitavel || "",
      valor: r2(t.valor), valor_pago: r2(t.valor_pago), desconto: r2(t.desconto), juros: r2(t.juros), acrescimo: r2(t.acrescimo), multa: r2(t.multa),
      filial: filial || { codigo: t.filial },
      cliente: cliente || null,
      vendedor: vendedor || null,
      serie: serie || null,
      tipo_recebimento: tipo || null,
      plano_financeiro: plano || null,
      centro_custo: centro || null,
      id_projeto: projeto || null,
      atividade: atividade || null,
      chave_mvto: nota || null,
      cad_nf: nota ? nota.codigo : null,
      numero_nf: nota ? nota.numero_nf : null,
      situacao: situacaoDe(titulo),
      baixado: baixado(t),
      edicao: { bloqueio: edicao.bloqueio, travas: edicao.travas },
    });
  } catch (error) {
    console.error("Erro ao buscar Contas a Receber:", error);
    res.status(500).json({ message: "Erro ao carregar o título a receber." });
  }
};

// ---------- Gravação ----------

/** Título como aparece no log (datas inválidas viram vazio, histórico em texto, competência MM/AAAA). */
async function lerParaLog(codigo) {
  const t = await ContasReceber.findOne({ where: { codigo }, raw: true });
  if (!t) return null;
  const [p] = await consultar(`SELECT PROVISAO provisao FROM ${FIN()}.ct_receb WHERE CODIGO = :codigo`, { codigo }).catch(() => [{}]);
  return {
    ...t,
    historico: textoHistorico(t.historico),
    vencimento: dataOuVazio(t.vencimento),
    data_pagamento: dataOuVazio(t.data_pagamento),
    data_lancamento: dataOuVazio(t.data_lancamento),
    caucao: dataOuVazio(t.caucao), cartorio: dataOuVazio(t.cartorio),
    provisao: (p && p.provisao) || "N",
  };
}

/** Normaliza o corpo: só os campos da tela, nos tipos do banco. */
function normalizar(corpo, inclusao) {
  const permitidos = inclusao ? [...EDITAVEIS, ...SO_NA_INCLUSAO] : EDITAVEIS;
  const d = {};
  for (const c of permitidos) if (corpo[c] !== undefined) d[c] = corpo[c];
  const inteiros = ["filial", "cliente", "vendedor", "plano_financeiro", "centro_custo", "serie", "tipo_recebimento", "parcela", "prazo_pontualidade", "chave_mvto"];
  for (const c of inteiros) if (d[c] !== undefined) d[c] = n(typeof d[c] === "object" && d[c] ? d[c].codigo : helper.verificarDecodificarPk(d[c]));
  for (const c of ["id_projeto", "id_atividade"]) if (d[c] !== undefined) d[c] = n(typeof d[c] === "object" && d[c] ? d[c].id_projeto ?? d[c].id_atividade : d[c]) || null;
  for (const c of ["valor", "desconto", "juros", "acrescimo", "desconto_pontualidade"]) {
    if (d[c] === undefined) continue;
    const t = String(d[c] ?? "").trim();
    d[c] = r2(typeof d[c] === "number" ? d[c] : Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t));
  }
  for (const c of ["documento", "num_bloqueto"]) if (d[c] !== undefined) d[c] = String(d[c] ?? "").trim();
  if (d.historico !== undefined) d.historico = d.historico === null ? "" : String(d.historico);
  if (d.competencia !== undefined) d.competencia = competenciaDesktop(d.competencia) || String(d.competencia ?? "").trim();
  for (const c of ["vencimento", "data_lancamento"]) if (d[c] !== undefined) d[c] = dataOuVazio(d[c]) || String(d[c] ?? "");
  if (d.provisao !== undefined) d.provisao = d.provisao === true || d.provisao === "S" || d.provisao === "true" || d.provisao === 1 ? "S" : "N";
  return d;
}

const vazio = (v) => v === null || v === undefined || String(v).trim() === "";
// Igualdade para saber o que mudou: textos sem espaços nas pontas, números pelo valor e "sem valor" = 0 (o desktop grava 0 ou nulo)
const iguais = (a, b) => String(a ?? "").trim() === String(b ?? "").trim()
  || (!vazio(a) && !vazio(b) && Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Number(a) === Number(b))
  || (vazio(a) && !vazio(b) && Number(b) === 0) || (vazio(b) && !vazio(a) && Number(a) === 0);

/** Validação do título (lista completa para o 422). `atual` = título gravado (alteração) com os dados já mesclados em `t`. */
async function validar(req, t, antes = null) {
  const erros = [];
  const filial = n(t.filial);
  if (!filial) erros.push("Informe a empresa.");
  else {
    const [e] = await consultar(`SELECT FILIAL f FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial });
    if (!e) erros.push(`Empresa ${filial} não encontrada.`);
    else if (!(await filiais.liberada(req, filial))) erros.push(`A empresa ${filial} não está liberada para você.`);
  }
  if (!String(t.documento || "").trim()) erros.push("Informe o documento.");
  else if (String(t.documento).length > 50) erros.push("O documento deve ter até 50 caracteres.");
  if (!n(t.cliente)) erros.push("Informe o cliente.");
  else if (!(await consultar(`SELECT CODIGO FROM ${PUB()}.cad_clie WHERE CODIGO = :v`, { v: n(t.cliente) })).length) erros.push(`Cliente ${t.cliente} não encontrado.`);
  if (!n(t.vendedor)) erros.push("Informe o vendedor.");
  else if (!(await consultar(`SELECT CODIGO FROM ${PUB()}.cad_vend WHERE CODIGO = :v`, { v: n(t.vendedor) })).length) erros.push(`Vendedor ${t.vendedor} não encontrado.`);
  if (!(n(t.valor) > 0)) erros.push("Informe o valor (maior que zero).");
  if (!dataOuVazio(t.vencimento)) erros.push("Informe o vencimento.");
  else if (vencimentos.erro(t.vencimento, antes && antes.vencimento)) erros.push(vencimentos.erro(t.vencimento));
  if (!dataOuVazio(t.data_lancamento)) erros.push("Informe a data de lançamento.");
  if (!competenciaDesktop(t.competencia)) erros.push("Informe a competência no formato MM/AAAA.");
  if (!n(t.tipo_recebimento)) erros.push("Informe o tipo de recebimento.");
  else if (!(await consultar(`SELECT CODIGO FROM ${FIN()}.tip_rece WHERE CODIGO = :v`, { v: n(t.tipo_recebimento) })).length) erros.push(`Tipo de recebimento ${t.tipo_recebimento} não encontrado.`);
  if (!n(t.plano_financeiro)) erros.push("Informe o plano financeiro.");
  else if (!(await consultar(`SELECT CODIGO FROM ${PRI()}.plano_financeiro WHERE CODIGO = :v`, { v: n(t.plano_financeiro) })).length) erros.push(`Plano financeiro ${t.plano_financeiro} não encontrado.`);
  if (n(t.centro_custo)) {
    if (!(await consultar(`SELECT CODIGO FROM ${PRI()}.centro_custo WHERE CODIGO = :v`, { v: n(t.centro_custo) })).length) erros.push(`Centro de custo ${t.centro_custo} não encontrado.`);
  } else if (filial && (await parametroEmpresa(filial, "CENTRO_CUSTO_OBRIGATORIO")) === "S") {
    erros.push("Informe o centro de custo (obrigatório nesta empresa, parâmetro \"Centro de custo obrigatório\").");
  }
  if (n(t.serie)) {
    const [s] = await consultar(`SELECT FILIAL f FROM ${PRI()}.series WHERE CODIGO = :v`, { v: n(t.serie) });
    if (!s) erros.push(`Série ${t.serie} não encontrada.`);
    else if (filial && n(s.f) && n(s.f) !== filial) erros.push(`A série ${t.serie} é de outra empresa.`);
  }
  if (t.id_atividade && !t.id_projeto) erros.push("Informe o projeto da atividade.");
  if (t.id_projeto && !(await consultar(`SELECT ID_PROJETO FROM ${PUB()}.projeto WHERE ID_PROJETO = :v`, { v: n(t.id_projeto) })).length) erros.push(`Projeto ${t.id_projeto} não encontrado.`);
  for (const [c, rotulo] of [["desconto", "O desconto"], ["juros", "Os juros"], ["acrescimo", "O acréscimo"], ["desconto_pontualidade", "O desconto de pontualidade"]]) {
    if (t[c] !== undefined && t[c] !== null && !(n(t[c]) >= 0)) erros.push(`${rotulo} não pode ser negativo.`);
  }
  if (t.prazo_pontualidade !== undefined && t.prazo_pontualidade !== null && !(n(t.prazo_pontualidade) >= 0)) erros.push("O prazo do desconto de pontualidade não pode ser negativo.");
  // Bloqueto (nosso número): não pode repetir no mesmo banco e cedente (desktop: VerificaNossoNum)
  const bloqueto = String(t.num_bloqueto || "").trim();
  if (bloqueto) {
    if (bloqueto.length > 25) erros.push("O bloqueto deve ter até 25 caracteres.");
    else if (n(t.tipo_recebimento)) {
      const [outro] = await consultar(`SELECT cr.CODIGO codigo FROM ${FIN()}.ct_receb cr
          JOIN ${FIN()}.tip_rece tr ON tr.CODIGO = cr.TIPO_RECEBIMENTO LEFT JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = tr.CONTA
          JOIN ${FIN()}.tip_rece nt ON nt.CODIGO = :tipo LEFT JOIN ${FIN()}.ct_mvto nm ON nm.CODIGO = nt.CONTA
         WHERE cr.NUM_BLOQUETO = :bloqueto AND cr.CODIGO <> :codigo AND IFNULL(TRIM(cm.BANCO), '') = IFNULL(TRIM(nm.BANCO), '') AND IFNULL(TRIM(tr.CEDENTE), '') = IFNULL(TRIM(nt.CEDENTE), '')
         LIMIT 1`, { tipo: n(t.tipo_recebimento), bloqueto, codigo: n(t.codigo) });
      if (outro) erros.push(`O bloqueto (nosso número) "${bloqueto}" já está no título ${outro.codigo} do mesmo banco e cedente.`);
    }
  }
  return erros;
}

function respostaValidacao(res, erros) {
  return res.status(422).json({ message: `Corrija os campos:<br>- ${erros.join("<br>- ")}`, erros });
}

function erroDeBanco(err) {
  const msg = String((err && err.parent && err.parent.sqlMessage) || (err && err.message) || "");
  if (/foreign key constraint fails/i.test(msg)) {
    if (/FILIAL/i.test(msg)) return "Empresa não encontrada.";
    if (/TIPO_RECEBIMENTO/i.test(msg)) return "Tipo de recebimento não encontrado.";
    return "Algum código informado não existe no cadastro de origem.";
  }
  if (err && err.name === "SequelizeValidationError") return err.errors.map((e) => e.message).join("; ");
  if (/Incorrect (date|decimal|integer)|Data truncated|Out of range/i.test(msg)) return "Valor inválido em algum campo (data, valor ou código).";
  return null;
}

/** Grava os campos (histórico e provisão fora do model). */
async function gravarCampos(codigo, dados, transaction) {
  const { historico, provisao, ...resto } = dados;
  if (Object.keys(resto).length) await ContasReceber.update(resto, { where: { codigo }, transaction });
  const sets = [];
  const repl = { codigo };
  if (historico !== undefined) { sets.push("HISTORICO = :historico"); repl.historico = historicoParaGravar(historico); }
  if (provisao !== undefined) { sets.push("PROVISAO = :provisao"); repl.provisao = provisao; }
  if (sets.length) await db_financeiro.query(`UPDATE ${FIN()}.ct_receb SET ${sets.join(", ")} WHERE CODIGO = :codigo`, { replacements: repl, transaction });
}

/**
 * Corpo de inclusão normalizado, com a data de lançamento (102.13) e os padrões das colunas.
 * Devolve { dados } ou { negado } (sem 102.13 para escolher outra data de lançamento).
 */
async function prepararInclusao(req, corpo) {
  const dados = normalizar(corpo || {}, true);
  const dia = hoje();
  // Lançamento: só com 102.13 a data é escolhida; sem ela vale a de hoje (desktop)
  if (!dados.data_lancamento || dados.data_lancamento !== dia) {
    if (dados.data_lancamento && !(await pode(req, PERMISSAO.lancamento))) return { negado: true };
    if (!dados.data_lancamento) dados.data_lancamento = dia;
  }
  if (dados.competencia === undefined || dados.competencia === "") dados.competencia = `${dia.slice(5, 7)}/${dia.slice(0, 4)}`;
  const padroes = { desconto: 0, juros: 0, acrescimo: 0, centro_custo: 0, serie: 0, parcela: 1, num_bloqueto: "", chave_mvto: 0, historico: "", provisao: "N" };
  Object.entries(padroes).forEach(([c, v]) => { if (dados[c] === undefined || dados[c] === null || dados[c] === "") dados[c] = v; });
  return { dados };
}

// Título nasce em aberto (a baixa só pelo serviço único) e fora de remessa/cobrança
const NASCE_EM_ABERTO = { valor_pago: 0, impres_duplic: "N", impresso: "N", em_remessa: "N", parcial: "N", multa: 0, agrup_destino: 0, agrup_origem: 0 }; // baixas-somente-leitura: título nasce em aberto

const MAX_PARCELAS = 120;
const TAMANHO_DOCUMENTO = 50; // ct_receb.DOCUMENTO

/**
 * Novo recebimento parcelado (botão "Parcelar" do cadastro do desktop, Receb_Div.pas): os dados comuns em `titulo` e cada
 * parcela em `parcelas` (documento, valor, vencimento, competência e centro de custo próprios). Tudo numa transação: com
 * qualquer erro nada é gravado (422 com a lista, citando a parcela). As parcelas são numeradas de 1 a N na ordem enviada,
 * nascem em aberto como o título único e cada uma vai para o log de auditoria.
 */
module.exports.createParcelado = async function (req, res) {
  try {
    if (!(await pode(req, PERMISSAO.novo))) return semPermissao(res, "incluir títulos a receber", PERMISSAO.novo);
    const corpo = req.body || {};
    const parcelas = Array.isArray(corpo.parcelas) ? corpo.parcelas : [];
    if (parcelas.length < 2 || parcelas.length > MAX_PARCELAS) return respostaValidacao(res, [`Informe de 2 a ${MAX_PARCELAS} parcelas.`]);

    const preparo = await prepararInclusao(req, corpo.titulo || {});
    if (preparo.negado) return semPermissao(res, "escolher a data de lançamento", PERMISSAO.lancamento);
    const comum = preparo.dados;
    ["valor", "vencimento", "competencia", "parcela", "documento", "num_bloqueto"].forEach((c) => delete comum[c]);
    const lista = parcelas.map((p, i) => {
      const parcela = normalizar(p || {}, false);
      const vencimento = dataOuVazio(parcela.vencimento);
      const competencia = parcela.competencia || (vencimento ? `${vencimento.slice(5, 7)}/${vencimento.slice(0, 4)}` : "");
      const centro = p && p.centro_custo !== undefined && p.centro_custo !== null && p.centro_custo !== "" ? n(parcela.centro_custo) : n(comum.centro_custo);
      return { ...comum, parcela: i + 1, documento: parcela.documento || "", valor: r2(parcela.valor), vencimento, competencia, centro_custo: centro, num_bloqueto: "" };
    });

    // Dados comuns: as regras do título único, conferidas uma vez com a primeira parcela
    const erros = await validar(req, lista[0]);
    const exigeCentro = comum.filial ? (await parametroEmpresa(comum.filial, "CENTRO_CUSTO_OBRIGATORIO")) === "S" : false;
    const centros = [...new Set(lista.map((p) => p.centro_custo).filter((c) => c > 0))];
    const existentes = centros.length
      ? new Set((await consultar(`SELECT CODIGO c FROM ${PRI()}.centro_custo WHERE CODIGO IN (:l)`, { l: centros })).map((c) => n(c.c)))
      : new Set();
    lista.forEach((p) => {
      const nome = `Parcela ${p.parcela}`;
      if (!p.documento) erros.push(`${nome}: informe o documento.`);
      else if (p.documento.length > TAMANHO_DOCUMENTO) erros.push(`${nome}: o documento tem mais de ${TAMANHO_DOCUMENTO} caracteres.`);
      if (!(p.valor > 0)) erros.push(`${nome}: informe o valor (maior que zero).`);
      if (!p.vencimento) erros.push(`${nome}: informe o vencimento.`);
      else if (p.parcela > 1 && vencimentos.erro(p.vencimento)) erros.push(`${nome}: ${vencimentos.erro(p.vencimento)}`);
      if (!competenciaDesktop(p.competencia)) erros.push(`${nome}: competência inválida (use MM/AAAA).`);
      if (p.centro_custo > 0 && !existentes.has(p.centro_custo)) erros.push(`${nome}: centro de custo ${p.centro_custo} não encontrado.`);
      else if (!p.centro_custo && exigeCentro && p.parcela > 1) erros.push(`${nome}: informe o centro de custo (obrigatório nesta empresa).`);
    });
    if (erros.length) return respostaValidacao(res, [...new Set(erros)]);

    const codigos = [];
    await db_financeiro.transaction(async (transaction) => {
      for (const dados of lista) {
        const { historico, provisao, ...resto } = dados;
        const novo = await ContasReceber.create({ ...resto, ...NASCE_EM_ABERTO }, { transaction });
        await gravarCampos(novo.codigo, { historico, provisao }, transaction);
        codigos.push(novo.codigo);
      }
    });
    for (let i = 0; i < codigos.length; i++) {
      await auditoria.registrar(req, { ...LOG, registroId: codigos[i], acao: "I", depois: await lerParaLog(codigos[i]),
        descricao: `doc. ${lista[i].documento} (parcela ${i + 1} de ${codigos.length})` });
    }
    res.status(201).json({ codigos: codigos.map((c) => helper.verificarCodificarPk(c)), quantidade: codigos.length, total: r2(lista.reduce((s, p) => s + p.valor, 0)) });
  } catch (err) {
    const motivo = erroDeBanco(err);
    if (motivo) return respostaValidacao(res, [motivo]);
    console.error("Erro ao incluir conta a receber parcelada:", err);
    res.status(500).json({ message: "Erro ao incluir as parcelas do recebimento. Nenhuma parcela foi gravada." });
  }
};

module.exports.create = async function (req, res) {
  try {
    if (!(await pode(req, PERMISSAO.novo))) return semPermissao(res, "incluir títulos a receber", PERMISSAO.novo);
    const preparo = await prepararInclusao(req, req.body);
    if (preparo.negado) return semPermissao(res, "escolher a data de lançamento", PERMISSAO.lancamento);
    const dados = preparo.dados;

    const erros = await validar(req, dados);
    if (erros.length) return respostaValidacao(res, erros);
    const { historico, provisao, ...resto } = dados;
    const novo = await ContasReceber.create({ ...resto, ...NASCE_EM_ABERTO }); // baixas-somente-leitura: título nasce em aberto
    await gravarCampos(novo.codigo, { historico, provisao });
    await auditoria.registrar(req, { ...LOG, registroId: novo.codigo, acao: "I", depois: await lerParaLog(novo.codigo), descricao: `doc. ${dados.documento}` });
    res.status(201).json({ codigo: helper.verificarCodificarPk(novo.codigo), message: `Título a receber ${novo.codigo} incluído.` });
  } catch (err) {
    const motivo = erroDeBanco(err);
    if (motivo) return respostaValidacao(res, [motivo]);
    console.error("Erro ao incluir conta a receber:", err);
    res.status(500).json({ message: "Erro ao incluir o título a receber." });
  }
};

module.exports.update = async function (req, res) {
  try {
    if (!(await pode(req, PERMISSAO.alterar))) return semPermissao(res, "alterar títulos a receber", PERMISSAO.alterar);
    const t = await tituloDaRota(req, res);
    if (!t) return;
    const antes = await lerParaLog(t.codigo);
    const [extra] = await consultar(`SELECT CONTA_DESCONTO conta_desconto, REPASSE_FINANCEIRO_PROJETOS_ID repasse FROM ${FIN()}.ct_receb WHERE CODIGO = :c`, { c: t.codigo });
    const { bloqueio, travas } = await travasDeEdicao(req, { ...t, ...(extra || {}) });
    if (bloqueio) return res.status(409).json({ message: bloqueio });

    const pedido = normalizar(req.body || {}, false);
    // Só o que mudou; campo travado que mudou recusa a gravação (403 se é permissão, 422 se é regra)
    const mudou = {};
    for (const [c, v] of Object.entries(pedido)) {
      const atual = c === "competencia" ? (competenciaDesktop(antes[c]) || antes[c]) : antes[c];
      if (!iguais(v, atual)) mudou[c] = v;
    }
    const recusados = Object.keys(mudou).filter((c) => travas[c]);
    if (recusados.length) {
      const porPermissao = recusados.filter((c) => travas[c].permissao);
      const lista = recusados.map((c) => `<b>${LOG.rotulos[c] || c}</b>: ${travas[c].motivo}`);
      return res.status(porPermissao.length ? 403 : 422).json({ message: `Não foi possível salvar:<br>${lista.join("<br>")}`, campos: recusados, erros: recusados.map((c) => `${LOG.rotulos[c] || c}: ${String(travas[c].motivo).replace(/<[^>]+>/g, " ")}`) });
    }
    if (!Object.keys(mudou).length) return res.json({ codigo: helper.verificarCodificarPk(t.codigo), message: "Nenhuma alteração." });

    const erros = await validar(req, { ...antes, ...mudou, codigo: t.codigo }, antes);
    if (erros.length) return respostaValidacao(res, erros);

    // Troca do tipo de um título com boleto registrado no banco (chamado 52384)
    const troca = mudou.tipo_recebimento !== undefined ? await baixaBoletoNaTroca(req, res, t) : null;
    if (troca && troca.respondido) return;

    // Valor do título mudou: o rateio é refeito pelos percentuais, a última linha com a diferença (services/financeiro/rateio.js)
    let recalculo = null;
    await db_financeiro.transaction(async (transaction) => {
      await gravarCampos(t.codigo, mudou, transaction);
      if (troca) await apagarDadosBoleto(t.codigo, mudou.num_bloqueto !== undefined, transaction);
      if (mudou.valor !== undefined) recalculo = await rateioServico.recalcular(transaction, "R", t.codigo);
    });
    const boleto = troca ? " (tipo trocado: baixa do boleto pedida ao banco e dados do boleto apagados)" : "";
    await auditoria.registrar(req, { ...LOG, registroId: t.codigo, acao: "A", antes, depois: await lerParaLog(t.codigo), descricao: `doc. ${antes.documento || ""}${boleto}`.trim() });
    if (recalculo) await auditoria.registrar(req, recalculo.log);
    // Cobrança por arquivo de remessa: a varredura põe a baixa na próxima remessa (sem esperar a rotina agendada)
    if (troca && troca.remessa.length) exclusaoBoleto.baixarDoMotor(troca.remessa).catch((e) => console.error("[Cobrança registrada] Baixa após a troca do tipo:", e.message));
    res.json({
      codigo: helper.verificarCodificarPk(t.codigo),
      message: `Título a receber ${t.codigo} atualizado.${troca ? " A baixa do boleto foi pedida ao banco." : ""}`,
      ...(troca ? { boleto_baixado: true } : {}),
    });
  } catch (err) {
    const motivo = erroDeBanco(err);
    if (motivo) return respostaValidacao(res, [motivo]);
    console.error("Erro na alteração do contas a receber:", err);
    res.status(500).json({ message: "Erro ao alterar o título a receber." });
  }
};

/**
 * Troca do tipo de recebimento de um título com boleto registrado no banco e ainda não baixado (chamado 52384). Como o
 * SAX desktop (CADRECEBER.pas: a troca do tipo apaga o nosso número e "apagar os dados do boleto" pede a baixa ao banco
 * antes de gravar), com as mesmas rotinas e a mesma permissão da exclusão (102.34): a tela confirma (409 confirmar_boleto,
 * depois ?baixar_boleto=S), a baixa é pedida ao banco e só então o título é gravado, sem os dados do boleto. Se o banco
 * não baixar, nada é gravado. Boleto que o SAX Web não consegue baixar (cobrança por arquivo, banco sem baixa pela API,
 * boleto sem a identificação do banco) impede a troca, com o caminho.
 * Devolve null (sem boleto registrado), { respondido: true } (já respondeu à tela) ou { remessa } (baixa feita ou na fila).
 */
async function baixaBoletoNaTroca(req, res, t) {
  const boletos = await exclusaoBoleto.analisar([t.codigo]);
  if (!boletos.registrados.length) return null;
  const responder = (status, corpo) => (res.status(status).json(corpo), { respondido: true });
  const aviso = "O tipo de recebimento não foi alterado";
  if (boletos.impedem.length) {
    const i = boletos.impedem[0];
    return responder(422, {
      message: `${aviso}: o título ${i.razao}. Baixe o boleto pelo MaestriaTech desktop ou no banco e depois troque o tipo.`,
      campos: ["tipo_recebimento"],
      erros: [`Tipo de recebimento: o título ${i.razao}.`],
    });
  }
  if (!(await pode(req, PERMISSAO.baixarBoleto))) {
    semPermissao(res, "trocar o tipo de recebimento de um título com boleto registrado no banco (a troca pede ao banco a baixa do boleto)", PERMISSAO.baixarBoleto);
    return { respondido: true };
  }
  // A tela confirma com o usuário antes (?baixar_boleto=S), como o desktop avisa que a troca apaga o nosso número
  if (String(req.query.baixar_boleto || "").toUpperCase() !== "S") {
    const r = boletos.registrados[0];
    return responder(409, {
      message: `Este título tem boleto registrado no banco${r.bloqueto ? ` (nosso número ${r.bloqueto})` : ""}. Ao trocar o tipo de recebimento, a baixa do boleto é pedida ao banco e os dados do boleto (nosso número e linha digitável) saem do título.`,
      confirmar_boleto: true,
      boletos: boletos.registrados.map((x) => ({ codigo: x.codigo, documento: x.documento, bloqueto: x.bloqueto })),
    });
  }
  const baixa = await exclusaoBoleto.baixarNoBanco(boletos.baixar);
  let remessa = [];
  if (!baixa.falhas.length && boletos.motor.length) {
    const motor = await exclusaoBoleto.baixarMotorNoBanco(boletos.motor, req.userId, { acao: "Troca do tipo de recebimento" });
    baixa.falhas.push(...motor.falhas);
    remessa = motor.remessa;
  }
  if (baixa.falhas.length) {
    const f = baixa.falhas[0];
    return responder(409, { message: `${aviso}: o banco não baixou o boleto (${f.motivo}). Tente de novo mais tarde ou baixe o boleto pelo MaestriaTech desktop.`, falhas: baixa.falhas });
  }
  return { remessa };
}

/**
 * Dados do boleto que saem do título depois da baixa no banco, como "apagar os dados do boleto" do desktop. O bloqueto
 * fica quando o usuário informou outro na mesma gravação. Colunas que a base não tem (ex.: CRESOL_ID) são ignoradas.
 */
async function apagarDadosBoleto(codigo, manterBloqueto, transaction) {
  const valores = { NUM_BLOQUETO: "''", EM_REMESSA: "'N'", IMPRESSO: "'N'", NOME_REMESSA: "''", LINHA_DIGITAVEL: "''", CRESOL_ID: "NULL", BOLETO_API_ID: "NULL", DATA_REGISTRO_BOLETO_API: "NULL", BAIXADO_API: "'N'" };
  if (manterBloqueto) delete valores.NUM_BLOQUETO;
  const existentes = new Set((await db_financeiro.query(`SHOW COLUMNS FROM ${FIN()}.ct_receb`, { type: Sequelize.QueryTypes.SELECT, transaction })).map((c) => String(c.Field).toUpperCase()));
  const sets = Object.entries(valores).filter(([c]) => existentes.has(c)).map(([c, v]) => `${c} = ${v}`);
  if (sets.length) await db_financeiro.query(`UPDATE ${FIN()}.ct_receb SET ${sets.join(", ")} WHERE CODIGO = :codigo`, { replacements: { codigo }, transaction });
}

/** Motivos que impedem excluir cada título (desktop: btnExcluirClick). */
async function bloqueiosExclusao(req, titulos) {
  const codigos = titulos.map((t) => t.codigo);
  const usados = async (sql) => new Set((await consultar(sql, { l: codigos }).catch(() => [])).map((x) => Number(x.c)));
  const [conta, caixa, cartao, transacao, comissaoPaga, notas] = await Promise.all([
    usados(`SELECT DISTINCT CT_PAGAR_RECEB c FROM ${FIN()}.contas_mvtos WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (:l)`), // baixas-somente-leitura
    usados(`SELECT DISTINCT CT_PAGAR_RECEB c FROM ${FIN()}.caixas_mvtos WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (:l)`), // baixas-somente-leitura
    usados(`SELECT DISTINCT CT_RECEB c FROM ${FIN()}.contas_cartoes WHERE CT_RECEB IN (:l)`),
    usados(`SELECT DISTINCT CONTA_RECEBER_GERADO_ID c FROM ${FIN()}.transacao_pgto WHERE CONTA_RECEBER_GERADO_ID IN (:l)`),
    usados(`SELECT DISTINCT COD_REC c FROM ${PRI()}.comis_pgto WHERE comis_paga > 0 AND COD_REC IN (:l)`),
    consultar(`SELECT CODIGO codigo, SITUACAO_NFE situacao, NUMERO_NF numero FROM ${PRI()}.cad_nf WHERE CODIGO IN (:l)`, { l: [...new Set(titulos.map((t) => n(t.chave_mvto)).filter(Boolean)), -1] }),
  ]);
  const extra = new Map((await consultar(`SELECT CODIGO c, CONTA_DESCONTO d, REPASSE_FINANCEIRO_PROJETOS_ID r FROM ${FIN()}.ct_receb WHERE CODIGO IN (:l)`, { l: codigos })).map((x) => [Number(x.c), x]));
  const nf = new Map(notas.map((x) => [Number(x.codigo), x]));
  const bloqueados = [];
  for (const t of titulos) {
    const m = [];
    const e = extra.get(Number(t.codigo)) || {};
    if (n(e.d) > 0) m.push("foi descontado no banco");
    if (baixado(t)) m.push("já foi recebido (estorne a baixa antes)");
    else if (conta.has(Number(t.codigo)) || caixa.has(Number(t.codigo))) m.push("tem lançamento de baixa no caixa ou em conta");
    if (n(t.agrup_destino) > 0) m.push("foi agrupado/desmembrado em outro título");
    if (n(t.agrup_origem) > 0) m.push("foi gerado por agrupamento/desmembramento (cancele o agrupamento no MaestriaTech desktop)");
    if (n(t.chave_mvto) > 0) {
      const nota = nf.get(n(t.chave_mvto));
      if (!nota || String(nota.situacao || "").toUpperCase() !== "R") m.push(`foi gerado pelo faturamento ${nota && nota.numero ? `nº ${nota.numero}` : t.chave_mvto} (exclua ou altere pelo faturamento)`);
    }
    if (n(e.r) > 0) m.push("está vinculado a um repasse financeiro de projeto");
    if (transacao.has(Number(t.codigo))) m.push("foi gerado pelo saldo de uma transação de contas a receber com contas a pagar");
    if (cartao.has(Number(t.codigo))) m.push("é de venda no cartão");
    if (comissaoPaga.has(Number(t.codigo))) m.push("tem comissão já paga");
    // Lote contábil ligado ao título: encerrado (ou de competência encerrada) impede; o aberto é excluído junto
    try {
      await contabilReceber.conferirNoEstorno(null, "", [], [t.codigo]);
    } catch (erro) {
      if (erro.status !== 409) throw erro;
      m.push("tem lote contábil encerrado ou de competência encerrada");
    }
    if (m.length) bloqueados.push({ codigo: t.codigo, documento: t.documento, motivo: m.join("; ") });
  }
  return bloqueados;
}

// Exclusão tudo ou nada: se algum título não puder ser excluído, nenhum é
module.exports.delete = async function (req, res) {
  const id = req.params.id;
  try {
    if (!(await pode(req, PERMISSAO.excluir))) return semPermissao(res, "excluir títulos a receber", PERMISSAO.excluir);
    const acesso = await acessoRecebimentos(req);
    if (!acesso.permitido) return res.status(403).json({ message: avisoConsultar(), permissao: PERMISSAO.consultar.codigo });
    const lista = [...new Set(String(id).split(",").map((v) => Number(helper.verificarDecodificarPk(v.trim()))).filter((v) => v > 0))];
    if (!lista.length) return res.status(422).json({ message: "Informe os títulos a excluir." });

    const titulos = await ContasReceber.findAll({ where: { codigo: { [Op.in]: lista } }, raw: true });
    const visiveis = [];
    for (const t of titulos) if ((await filiais.liberada(req, t.filial)) && tituloLiberado(acesso, t)) visiveis.push(t);
    const faltando = lista.filter((c) => !visiveis.some((t) => Number(t.codigo) === c));
    if (faltando.length) return res.status(404).json({ message: `Título(s) não encontrado(s): ${faltando.join(", ")}. Nada foi excluído.` });

    const bloqueados = await bloqueiosExclusao(req, visiveis);
    // Boleto registrado no banco (chamado 52462; desktop: btnExcluirClick + baixarBoletoAPI, permissão 102.34)
    const boletos = await exclusaoBoleto.analisar(lista);
    for (const i of boletos.impedem) {
      const ja = bloqueados.find((x) => Number(x.codigo) === i.codigo);
      if (ja) ja.motivo += `; ${i.motivo}`;
      else bloqueados.push(i);
    }
    if (bloqueados.length) {
      return res.status(409).json({
        message: `Nenhum título foi excluído. Não podem ser excluídos:<br>${bloqueados.map((b) => `- ${b.codigo}${b.documento ? ` (doc. ${b.documento})` : ""}: ${b.motivo}`).join("<br>")}`,
        bloqueados,
      });
    }

    // Tarefas ligadas aos títulos: a tela confirma antes (?tarefas=1) e elas saem junto
    const comTarefas = await tarefasTitulo.confirmacaoDaExclusao(req, "R", lista);
    if (comTarefas) return res.status(409).json(comTarefas);

    let baixadosNoBanco = new Set();
    let emRemessa = [];
    if (boletos.registrados.length) {
      if (!(await pode(req, PERMISSAO.baixarBoleto))) {
        return semPermissao(res, "excluir títulos com boleto registrado no banco (a exclusão pede ao banco a baixa do boleto)", PERMISSAO.baixarBoleto);
      }
      // A tela confirma com o usuário antes (?baixar_boleto=S), como o desktop pergunta se baixa no banco
      if (String(req.query.baixar_boleto || "").toUpperCase() !== "S") {
        const qtd = boletos.registrados.length;
        return res.status(409).json({
          message: `${qtd === 1 ? "1 título tem boleto registrado" : `${qtd} títulos têm boleto registrado`} no banco. Ao excluir, a baixa do boleto é pedida ao banco.`,
          confirmar_boleto: true,
          boletos: boletos.registrados.map((x) => ({ codigo: x.codigo, documento: x.documento })),
        });
      }
      const baixa = await exclusaoBoleto.baixarNoBanco(boletos.baixar);
      // Boletos registrados pelo SAX Web: também antes de excluir, só com a confirmação do banco
      if (!baixa.falhas.length && boletos.motor.length) {
        const motor = await exclusaoBoleto.baixarMotorNoBanco(boletos.motor, req.userId);
        baixa.baixados.push(...motor.baixados);
        baixa.falhas.push(...motor.falhas);
        emRemessa = motor.remessa;
      }
      if (baixa.falhas.length) {
        return res.status(409).json({
          message: `Nenhum título foi excluído. O banco não baixou o boleto de:<br>${baixa.falhas.map((f) => `- ${f.codigo}${f.documento ? ` (doc. ${f.documento})` : ""}: ${f.motivo}`).join("<br>")}`
            + (baixa.baixados.length ? `<br><br>Já baixados no banco (os títulos continuam no sistema; exclua de novo): ${baixa.baixados.join(", ")}.` : ""),
          falhas: baixa.falhas,
          baixados: baixa.baixados,
        });
      }
      baixadosNoBanco = new Set([...baixa.baixados, ...emRemessa.map((x) => x.codigo)]);
    }

    const antes = new Map();
    let lotesExcluidos = [];
    for (const c of lista) antes.set(c, await lerParaLog(c));
    let tarefas = null;
    await db_financeiro.transaction(async (transaction) => {
      tarefas = await tarefasTitulo.excluir(req, lista, transaction, "R");
      await db_financeiro.query(`DELETE FROM ${FIN()}.ct_rateio WHERE RECEBER_ID IN (:l) AND PAGAR_ID = 0`, { replacements: { l: lista }, transaction });
      const excluidos = await ContasReceber.destroy({ where: { codigo: { [Op.in]: lista } }, transaction });
      if (excluidos !== lista.length) throw new Error("A quantidade excluída não confere; nada foi excluído.");
      const lotes = await contabilReceber.conferirNoEstorno(transaction, "Um dos títulos", [], lista);
      lotesExcluidos = await contabilReceber.excluirNoEstorno(transaction, lotes);
    });
    for (const l of lotesExcluidos) await auditoria.logDesktop(req, "3", `LOTE CONTÁBIL ${l.id} EXCLUÍDO - VIA EXCLUSÃO DE RECEBIMENTO - Cód.: ${lista.join(", ")}`);
    for (const c of lista) {
      const r = antes.get(c);
      const boleto = baixadosNoBanco.has(c) ? " (baixa do boleto pedida ao banco)" : "";
      await auditoria.registrar(req, { ...LOG, registroId: c, acao: "E", antes: r, descricao: `doc. ${(r && r.documento) || ""}${boleto}`.trim() });
    }
    await tarefas.concluir();
    // Cobrança por arquivo de remessa: a varredura põe a baixa na próxima remessa (sem esperar a rotina agendada)
    if (emRemessa.length) exclusaoBoleto.baixarDoMotor(emRemessa).catch((e) => console.error("[Cobrança registrada] Baixa após exclusão:", e.message));
    res.json({ message: lista.length === 1 ? `Título ${lista[0]} excluído.` : `${lista.length} títulos excluídos.`, excluidos: lista });
  } catch (err) {
    const msg = String((err && err.parent && err.parent.sqlMessage) || (err && err.message) || "");
    if (/foreign key constraint fails/i.test(msg)) return res.status(409).json({ message: "Nenhum título foi excluído: algum deles ainda é usado em outra tabela do sistema." });
    console.error("Erro ao excluir contas a receber:", err);
    res.status(500).json({ message: `Erro na exclusão do(s) título(s) ${id}. Nada foi excluído.` });
  }
};

/** GET /contas_receber/permissao/:acao — compatibilidade com telas antigas (novo, editar, baixar). */
module.exports.verificarPermissaoAcao = async function (req, res) {
  const mapa = { novo: [PERMISSAO.novo, "incluir títulos a receber"], editar: [PERMISSAO.alterar, "alterar títulos a receber"], baixar: [{ codigo: "102.08", funcao: "102 - Geral &gt; Marcar Baixar (102.08)" }, "baixar recebimentos"] };
  const item = mapa[req.params.acao];
  if (!item) return res.status(422).json({ message: "Ação desconhecida." });
  if (!(await pode(req, item[0]))) return semPermissao(res, item[1], item[0]);
  res.json({ ok: true });
};

// Regras compartilhadas com a prévia/ações, a baixa, a análise do CRM e os resumos de cliente e de empresa
module.exports.acessoRecebimentos = acessoRecebimentos;
module.exports.condicaoAcesso = condicaoAcesso;
module.exports.tituloLiberado = tituloLiberado;
module.exports.tituloDaRota = tituloDaRota;
module.exports.situacaoDe = situacaoDe;
module.exports.textoHistorico = textoHistorico;
module.exports.competenciaDesktop = competenciaDesktop;
module.exports.baixado = baixado;
module.exports.PERMISSAO = PERMISSAO;
module.exports.avisoPermissao = avisoPermissao;
// Montagem das linhas da listagem (reaproveitada por Recebimentos > Cobranças)
module.exports.complementos = complementos;
module.exports.formatarTitulo = formatarTitulo;
module.exports.dataOuVazio = dataOuVazio;
module.exports.parametroSistema = parametroSistema;
// Filtros da listagem, rótulos do log e leitura para o log (reaproveitados pela alteração dinâmica)
module.exports.montarFiltros = montarFiltros;
module.exports.ordemFixa = ordemFixa;
module.exports.LOG = LOG;
module.exports.PERMISSAO_FATURAMENTO = PERMISSAO_FATURAMENTO;
module.exports.parametroEmpresa = parametroEmpresa;
module.exports.hoje = hoje;
module.exports._interno = { normalizar, travasDeEdicao, iguais, baixaBoletoNaTroca };
