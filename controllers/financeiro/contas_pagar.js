const Op = require("sequelize").Op;
const ContasPagar = require("../../models/financeiro/contas_pagar");
const PlanoFinanceiro = require("../../models/financeiro/plano_financeiro");
const Fornecedor = require("../../models/compra/fornecedor");
const TipoReceb = require("../../models/financeiro/tipo_recebimento.js");
const Filial = require("../../models/parametro/empresa");
const Serie = require("../../models/geral/series");
const helper = require("../../utils/helper.util");
const CentroCusto = require("../../models/financeiro/centro_custo.js");
const Projeto = require("../../models/auxiliares/projeto.js");
const Colaborador = require("../../models/vendas/colaborador.js");
const Sequelize = require("sequelize");
const alcada = require("../../services/financeiro/alcada/motor");
const aprovacaoPagar = require("../../utils/aprovacao_pagar");
const filiais = require("../../utils/filiais_usuario");
const vencimentos = require("../../utils/vencimento");
const fornecedorColaborador = require("../../utils/fornecedor_colaborador");
const db_financeiro = require("../../databases/sq_financeiro");
const auditoria = require("../../utils/auditoria");
const ContasPagarService = require("../../services/financeiro/contas_pagar");
const rateioServico = require("../../services/financeiro/rateio");
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const tetoGastos = require("../../services/financeiro/teto_gastos");
const filtrosPagar = require('./contas_pagar_filtros');
const acrescimosListagem = require("../../services/financeiro/acrescimos_listagem");
const retrabalhoVinculos = require("../../services/ppcp/retrabalho_vinculos");
const tarefasTitulo = require("../crm/oportunidade_tarefas");

// Permissões do desktop: 115 - Pagamentos - Lançamentos (permissoes_funcoes)
const PERMISSAO = {
  consultar: "115.01",
  novo: "115.02",
  alterar: "115.03",
  excluir: "115.04",
  aprovar: "115.16",
  verSemAprovacao: "115.23",
  verFaturamento: "143.07",
  verManuais: "162.01",
};
const CAMINHO_PERMISSAO = "Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral";

function semPermissao(res, acao, funcao) {
  return res.status(403).json({
    message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`,
  });
}

// Quem não tem 115.23 (Visualizar pagamento sem aprovação) só enxerga títulos aprovados, em qualquer tela, quando a
// empresa usa a aprovação (utils/aprovacao_pagar.js). Sem `filial`: true só se não há restrição nenhuma.
async function veSemAprovacao(req, filial) {
  const r = await aprovacaoPagar.restricao(req);
  if (!r) return true;
  if (filial === undefined) return false;
  return !(await aprovacaoPagar.exige(req, filial));
}

// Rótulos do log de auditoria (mesmos nomes da tela de Pagamentos)
const LOG = {
  tabela: "ct_pagar",
  entidade: "Conta a pagar",
  rotulos: {
    filial: "Empresa", documento: "Documento", fornecedor: "Fornecedor", comprador: "Comprador", valor: "Valor",
    vencimento: "Vencimento", historico: "Histórico", centro_custo: "Plano financeiro", serie: "Série",
    parcela: "Parcela", depart: "Centro de custo", valor_pago: "Valor pago", data_pagamento: "Data do pagamento",
    data_lancamento: "Data de lançamento", desconto: "Desconto", juros: "Juros", tipo_pagamento: "Forma de pagamento",
    id_projeto: "Projeto", retrabalho_id: "Retrabalho", competencia: "Competência", chave_mvto: "Faturamento", liberado_pagamento: "Pagamento aprovado",
    perc_mult: "% multa", perc_juros: "% juros", parcial: "Parcial",
  },
  ignorar: ["agrup_destino", "id_atividade", "aprovador_id"],
};

// Campos que só a rota de aprovação grava
const CAMPOS_APROVACAO = ["liberado_pagamento", "aprovador_id", "data_aprovacao", "LIBERADO_PAGAMENTO", "APROVADOR_ID", "DATA_APROVACAO"];
// Campos da baixa: só o serviço único de baixa grava (services/financeiro/baixa/, rota /baixa_titulos); o cadastro os ignora
const CAMPOS_BAIXA = ["valor_pago", "data_pagamento", "VALOR_PAGO", "DATA_PGTO", "cod_caixa", "COD_CAIXA"];

function dataOuVazio(valor) {
  const texto = String(valor || "").substring(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(texto) && texto > "1900-01-01" ? texto : "";
}

function textoHistorico(valor) {
  if (!valor) return "";
  if (Buffer.isBuffer(valor)) return valor.toString("utf8");
  if (valor.type === "Buffer" && Array.isArray(valor.data)) return Buffer.from(valor.data).toString("utf8");
  return String(valor);
}

/** Título como aparece no log (datas inválidas do desktop viram vazio, histórico em texto). */
async function lerParaLog(codigo, transaction) {
  const titulo = await ContasPagar.findOne({ where: { codigo }, raw: true, transaction });
  if (!titulo) return null;
  return {
    ...titulo,
    historico: textoHistorico(titulo.historico),
    vencimento: dataOuVazio(titulo.vencimento),
    data_pagamento: dataOuVazio(titulo.data_pagamento),
    data_lancamento: dataOuVazio(titulo.data_lancamento),
    retrabalho_id: ((await retrabalhoVinculos.resumo(titulo.retrabalho_id, transaction)) || {}).texto || "",
  };
}

function erroDeBanco(err) {
  const msg = String((err && (err.parent && err.parent.sqlMessage)) || (err && err.message) || "");
  if (/foreign key constraint fails/i.test(msg)) {
    if (/FORNECEDOR/i.test(msg)) return "Fornecedor não encontrado.";
    if (/FILIAL/i.test(msg)) return "Empresa não encontrada.";
    if (/MOEDA/i.test(msg)) return "Moeda não encontrada.";
    return "Algum código informado não existe no cadastro de origem.";
  }
  if (err && err.name === "SequelizeValidationError") return err.errors.map((e) => e.message).join("; ");
  if (/Incorrect (date|decimal|integer)|Data truncated|Out of range/i.test(msg)) return "Valor inválido em algum campo (data, valor ou código).";
  return null;
}

/** Validação do título (422 com a lista completa). Na alteração só confere o que veio no corpo. */
async function validar(dados, inclusao, req = null, atual = null) {
  const erros = [];
  const veio = (c) => inclusao || dados[c] !== undefined;
  if (veio("filial")) {
    const filial = Number(dados.filial) || 0;
    if (!filial) erros.push("Informe a empresa.");
    else if (!(await Filial.findOne({ where: { codigo: filial }, attributes: ["codigo"] }))) erros.push(`Empresa ${filial} não encontrada.`);
    else if (req && !(await filiais.liberada(req, filial))) erros.push(`A empresa ${filial} não está liberada para você.`);
    // Parâmetro do sistema ALTERAR_FILIAL_PAG_REC_FAT: título gerado por faturamento só troca de empresa com "Sim"
    if (atual && Number(atual.chave_mvto) > 0 && filial && filial !== Number(atual.filial) && (await parametroSistema("ALTERAR_FILIAL_PAG_REC_FAT")) !== "S") {
      erros.push("A empresa de um título gerado por faturamento não pode ser alterada (parâmetro do sistema \"Alterar a empresa de títulos de faturamento\").");
    }
  }
  if (veio("fornecedor")) {
    const fornecedor = Number(dados.fornecedor) || 0;
    if (!fornecedor) erros.push("Informe o fornecedor.");
    else if (!(await Fornecedor.findOne({ where: { codigo: fornecedor }, attributes: ["codigo"] }))) erros.push(`Fornecedor ${fornecedor} não encontrado.`);
    else if (req && !(await fornecedorColaborador.liberado(req, fornecedor))) erros.push(fornecedorColaborador.MENSAGEM);
  }
  // Parâmetro da empresa CENTRO_CUSTO_OBRIGATORIO (da empresa do título): exige o centro de custo
  if (veio("depart") || veio("filial")) {
    const filial = Number(dados.filial !== undefined ? dados.filial : atual && atual.filial) || 0;
    const depart = Number(dados.depart !== undefined ? dados.depart : atual && atual.depart) || 0;
    if (filial && !depart && (await parametroEmpresa(filial, "CENTRO_CUSTO_OBRIGATORIO")) === "S") erros.push("Informe o centro de custo (obrigatório nesta empresa).");
  }
  if (veio("valor") && !(parseFloat(dados.valor) > 0)) erros.push("Informe o valor (maior que zero).");
  if (veio("vencimento") && !dataOuVazio(dados.vencimento)) erros.push("Informe o vencimento.");
  else if (veio("vencimento") && vencimentos.erro(dados.vencimento, atual && atual.vencimento)) erros.push(vencimentos.erro(dados.vencimento));
  erros.push(...(await codigosInexistentes(dados, veio)));
  // Retrabalho vinculado: vazio ou 0 = sem retrabalho (null); fora do corpo, fica o gravado
  if (dados.retrabalho_id !== undefined) {
    const retrabalho = await retrabalhoVinculos.validar(req, dados.retrabalho_id, { atual: atual && atual.retrabalho_id });
    dados.retrabalho_id = retrabalho.valor;
    if (retrabalho.erro) erros.push(retrabalho.erro);
  }
  return erros;
}

/**
 * Códigos de vínculo que não existem na tabela de origem (plano, centro, tipo de pagamento, comprador, projeto e
 * atividade). 0 ou vazio é "sem vínculo", como no desktop. Sem esta conferência nasciam os órfãos achados na revisão
 * do banco de 18/12/2026 (plano e projeto inexistentes em ct_pagar).
 */
const VINCULOS = [
  { campo: "centro_custo", nome: "Plano financeiro", tabela: (p) => `${p}_principal.plano_financeiro`, chave: "CODIGO" },
  { campo: "depart", nome: "Centro de custo", tabela: (p) => `${p}_principal.centro_custo`, chave: "CODIGO" },
  { campo: "tipo_pagamento", nome: "Tipo de pagamento", tabela: (p) => `${p}_financeiro.tip_rece`, chave: "CODIGO" },
  { campo: "comprador", nome: "Comprador", tabela: (p) => `${p}_publico.cad_vend`, chave: "CODIGO" },
  { campo: "id_projeto", nome: "Projeto", tabela: (p) => `${p}_publico.projeto`, chave: "ID_PROJETO" },
  { campo: "id_atividade", nome: "Atividade", tabela: (p) => `${p}_publico.projeto_atividades`, chave: "ID_ATIVIDADE" },
];

async function codigosInexistentes(dados, veio) {
  const erros = [];
  const prefixo = bancoEmpresa.prefixo();
  for (const v of VINCULOS) {
    if (!veio(v.campo)) continue;
    const codigo = Number(dados[v.campo]) || 0;
    if (codigo <= 0) continue;
    const [linha] = await consultarPrincipal(`SELECT 1 AS existe FROM ${v.tabela(prefixo)} WHERE ${v.chave} = :codigo LIMIT 1`, { codigo });
    if (!linha) erros.push(`${v.nome} ${codigo} não encontrado.`);
  }
  return erros;
}

const consultarPrincipal = (sql, replacements) => db_financeiro.query(sql, { replacements, type: Sequelize.QueryTypes.SELECT });
async function parametroSistema(coluna) {
  const [p] = await consultarPrincipal(`SELECT ${coluna} v FROM ${bancoEmpresa.prefixo()}_principal.parametros LIMIT 1`);
  return p ? String(p.v || "").toUpperCase() : "";
}
async function parametroEmpresa(filial, coluna) {
  const [e] = await consultarPrincipal(`SELECT ${coluna} v FROM ${bancoEmpresa.prefixo()}_principal.empresas WHERE FILIAL = :filial`, { filial });
  return e ? String(e.v || "").toUpperCase() : "";
}

function respostaValidacao(res, erros) {
  return res.status(422).json({ message: `Corrija os campos:<br>- ${erros.join("<br>- ")}`, erros });
}

// Teto de gastos (parâmetro ATIVAR_TETO_GASTOS): passar do teto exige 115.22 (services/financeiro/teto_gastos.js)
function respostaTeto(res, bloqueios) {
  return res.status(403).json({ message: new tetoGastos.ErroTetoGastos(bloqueios).mensagem, erros: bloqueios, teto_gastos: true });
}
const CAMPOS_TETO = ["valor", "centro_custo", "depart", "id_projeto", "id_atividade", "competencia"];

async function completarTitulos(lista) {
  const codigos = lista.map((t) => t.codigo);
  const [extras, alcadas] = await Promise.all([ContasPagarService.complementos(codigos), situacoesAlcada(codigos)]);
  return lista.map((t) => ({ ...t, ...(extras.get(Number(t.codigo)) || {}), alcada: alcadas.get(Number(t.codigo)) || null }));
}

/**
 * Situação da aprovação por alçada (selo da listagem e exportação): { situacao A|P|R|AP|X, nivel_exigido, nivel_atual,
 * prazo_sla, prazo_vencido, sem_aprovador }. Título fora da alçada (ou base sem as tabelas da alçada) fica sem a chave.
 */
async function situacoesAlcada(codigos) {
  const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
  const mapa = new Map();
  if (!lista.length) return mapa;
  const FIN = `${bancoEmpresa.prefixo()}_financeiro`;
  const linhas = await db_financeiro.query(`SELECT a.PAGAR_ID AS codigo, a.SITUACAO AS situacao, a.SEM_APROVADOR AS sem_aprovador,
        nx.CODIGO AS nivel_exigido, na.CODIGO AS nivel_atual, DATE_FORMAT(a.PRAZO_SLA, '%Y-%m-%d %H:%i:%s') AS prazo_sla,
        (SELECT COUNT(*) FROM ${FIN}.aprovacao_pendencia pd WHERE pd.PAGAR_ID = a.PAGAR_ID AND pd.SITUACAO = 'A') AS duvidas
      FROM ${FIN}.aprovacao_titulo a
      LEFT JOIN ${FIN}.alcada_nivel nx ON nx.ID = a.NIVEL_EXIGIDO_ID
      LEFT JOIN ${FIN}.aprovacao_etapa e ON e.ID = a.ETAPA_ATUAL
      LEFT JOIN ${FIN}.alcada_nivel na ON na.ID = e.NIVEL_ID
      WHERE a.PAGAR_ID IN (:lista)`, { type: Sequelize.QueryTypes.SELECT, replacements: { lista } })
    // Base sem o script da alçada (a mesma API atende todos os clientes): todos fora da alçada
    .catch(() => []);
  if (!linhas.length) return mapa;
  const agora = require("../../services/financeiro/alcada/motor").agoraTexto();
  for (const l of linhas) {
    const aguardando = ["A", "P"].includes(l.situacao);
    mapa.set(Number(l.codigo), {
      situacao: l.situacao,
      nivel_exigido: l.nivel_exigido || "",
      nivel_atual: aguardando ? l.nivel_atual || "" : "",
      prazo_sla: aguardando ? l.prazo_sla || null : null,
      prazo_vencido: aguardando && !!l.prazo_sla && l.prazo_sla < agora,
      sem_aprovador: l.sem_aprovador === "S",
      duvida_aberta: Number(l.duvidas) > 0,
    });
  }
  return mapa;
}

// Usuário que não é supervisor só vê os títulos das empresas vinculadas a ele no cadastro do colaborador
const AVISO_SEM_EMPRESA = "Seu usuário não tem empresa liberada, por isso nenhum título aparece. Peça a um supervisor para liberar as empresas em Cadastros > Colaboradores > Liberação de filial.";

// Situação do título, como a consulta do desktop (PAGAR.pas, ExibirDados)
const SEM_DATA = (coluna) => `(${coluna} IS NULL OR ${coluna} <= '1900-01-01')`;
const SQL_PENDENTE = `IFNULL(VALOR_PAGO, 0) = 0 AND IFNULL(DESCONTO, 0) <> IFNULL(VALOR, 0) AND ${SEM_DATA("DATA_PGTO")} AND ${SEM_DATA("INADIMPLENCIA")}`;
const SQL_PAGO = `(IFNULL(VALOR_PAGO, 0) > 0 OR (IFNULL(DESCONTO, 0) = IFNULL(VALOR, 0) AND DATA_PGTO > '1900-01-01'))`;

// Origem dos títulos que o usuário vê, como no desktop (PAGAR.pas): 143.07 (Provenientes de faturamento > Visualizar)
// libera os gerados por faturamento (CHAVE_MVTO <> 0) e 162.01 (Visualizar pagamentos cadastrados manualmente) os
// lançados à mão; sem as duas, nenhum. Supervisor e acesso restrito veem todos.
const AVISO_SEM_ORIGEM = "Seu usuário não tem permissão para ver títulos a pagar gerados por faturamento (143.07) nem lançados manualmente (162.01), por isso nenhum título aparece. Peça a um supervisor para liberar em Cadastros > Colaboradores > Permissões de Acesso > Aba Financeiro > Pagamentos > Lançamentos/baixas.";
async function origemVisivel(req) {
  if (req.supervisor === "S" || req.restrito) return "todos";
  if (req._origemPagar) return req._origemPagar;
  const [nf, manuais] = await Promise.all([
    helper.verificarPermissao(PERMISSAO.verFaturamento, req.userId),
    helper.verificarPermissao(PERMISSAO.verManuais, req.userId),
  ]);
  req._origemPagar = nf && manuais ? "todos" : nf ? "faturamento" : manuais ? "manuais" : "nenhum";
  return req._origemPagar;
}
/** Condição SQL da origem visível (vazia quando vê todos); `apelido` qualifica a coluna CHAVE_MVTO. */
async function condicaoOrigem(req, apelido = "") {
  const coluna = `${apelido ? apelido + "." : ""}CHAVE_MVTO`;
  const origem = await origemVisivel(req);
  if (origem === "faturamento") return `IFNULL(${coluna}, 0) <> 0`;
  if (origem === "manuais") return `IFNULL(${coluna}, 0) = 0`;
  if (origem === "nenhum") return "1 = 0";
  return "";
}
/** Resposta 403 quando o título (pela CHAVE_MVTO) é de uma origem que o usuário não vê; devolve true se respondeu. */
async function barrarOrigem(req, res, chaveMvto) {
  const origem = await origemVisivel(req);
  const daNota = Number(chaveMvto) > 0;
  if (origem === "todos" || (origem === "faturamento" && daNota) || (origem === "manuais" && !daNota)) return false;
  const caminho = "Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; "
    + (daNota ? "143 - Provenientes de faturamento &gt; Marcar Visualizar (143.07)" : "162 - Visualizar pagamentos cadastrados manualmente &gt; Marcar Visualizar (162.01)");
  res.status(403).json({ message: `Você não tem permissão para visualizar pagamentos ${daNota ? "gerados por faturamento" : "cadastrados manualmente"}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho}</small>` });
  return true;
}

/**
 * Títulos que o usuário vê, além das empresas liberadas: { condicoes: [SQL sobre ct_pagar], aviso }. Usada pela listagem e
 * pelo gerador de relatórios (services/relatorios/fontes/contas_pagar.js).
 */
async function condicoesVisibilidade(req) {
  const condicoes = [];
  let aviso = null;
  // Lista de fornecedores do colaborador (parâmetro do sistema FORNECEDOR_COLABORADOR)
  const regraFornecedores = (await fornecedorColaborador.condicao(req, "FORNECEDOR")).replace(/^ AND /, "");
  if (regraFornecedores) condicoes.push(regraFornecedores);
  // Origem visível (143.07 faturamento / 162.01 manuais), como o desktop
  const regraOrigem = await condicaoOrigem(req);
  if (regraOrigem) {
      condicoes.push(regraOrigem);
      if (regraOrigem === "1 = 0") aviso = AVISO_SEM_ORIGEM;
  }
  // Sem 115.23 só os aprovados, nas empresas que usam a aprovação (utils/aprovacao_pagar.js)
  const regraAprovacao = await aprovacaoPagar.condicao(req);
  if (regraAprovacao) {
      // Aprovador da alçada vê os títulos da cadeia dele mesmo sem 115.23 (services/financeiro/alcada)
      const daCadeia = (await alcada.titulosDoAprovador(req.userId)).map(Number).filter((c) => c > 0);
      condicoes.push(daCadeia.length ? `(${regraAprovacao} OR CODIGO IN (${daCadeia.join(",")}))` : regraAprovacao);
  }
  return { condicoes, aviso };
}

/** GET /contas_pagar/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosPagar.catalogo(req, res);

/**
 * Condições da listagem (GET /contas_pagar) a partir dos parâmetros `q` (os mesmos da query): situação, período,
 * empresas liberadas, lista de fornecedores do colaborador, projeto, agrupamento, fornecedor, aprovação (115.23 e
 * alçada), origem (143.07/162.01), planos fora do resultado, busca por texto e filtro avançado. Usada também pela alteração dinâmica
 * (contas_pagar_alteracao.js) para "todos os filtrados". Devolve { where, aviso } ou { erro: { status, message, erros } }.
 */
async function montarFiltros(req, q) {
  // Condições combinadas com AND (cada filtro entra como um item)
  const condicoes = [];
  let aviso = null;
  const where = { [Op.and]: condicoes };
  const literal = (sql) => condicoes.push(Sequelize.literal(sql));

  // FILTRO DE SITUAÇÃO, com as mesmas regras da consulta do desktop (PAGAR.pas, ExibirDados):
  // pendente = sem valor pago, desconto diferente do valor, sem data de pagamento e fora de perdido (inadimplência);
  // pago = com valor pago ou quitado só com desconto; perdido = com data de inadimplência
  switch (q.situacao || "pendentes") {
      case 'recebidos':
      case 'pagos':
          literal(SQL_PAGO);
          break;
      case 'perdidos':
          literal("INADIMPLENCIA > '1900-01-01'");
          break;
      case 'todos':
          // "Todos": não filtra pela situação (pendentes, pagos e perdidos)
          break;
      default:
          literal(SQL_PENDENTE);
  }

  // FILTRO DE DATA INICIAL E FINAL (por tipo de data)
  if (q.data_inicial || q.data_final) {
      let campoData = "vencimento";
      if (q.tipo_data === "lancamento") {
          campoData = "data_lancamento";
      } else if (q.tipo_data === "pagamento" || q.tipo_data === "recebido") {
          campoData = "data_pagamento";
      }
      
      const intervalo = {};
      if (q.data_inicial && q.data_inicial !== "") {
          intervalo[Op.gte] = q.data_inicial;
      }
      if (q.data_final && q.data_final !== "") {
          intervalo[Op.lte] = q.data_final;
      }
      condicoes.push({ [campoData]: intervalo });
  }
  
  // OUTROS FILTROS EXISTENTES
  // Só as empresas liberadas para o usuário (utils/filiais_usuario.js); pedir outra responde 403
  const idsFiliais = await filiais.permitidas(req);
  if (q.filial && q.filial !== "") {
      if (!(await filiais.liberada(req, q.filial))) return { erro: { status: 403, message: "Esta empresa não está liberada para você." } };
      condicoes.push({ filial: q.filial });
  } else if (idsFiliais !== null) {
      condicoes.push({ filial: { [Op.in]: idsFiliais.length > 0 ? idsFiliais : [-1] } });
      if (!idsFiliais.length) aviso = AVISO_SEM_EMPRESA;
  }
  // Fornecedores do colaborador, origem visível e aprovação
  const visibilidade = await condicoesVisibilidade(req);
  visibilidade.condicoes.forEach(literal);
  if (visibilidade.aviso && !aviso) aviso = visibilidade.aviso;
  if (q.projeto && q.projeto !== "") {
      condicoes.push({ id_projeto: q.projeto });
  }
  if (q.id_atividade && q.id_atividade !== "") {
      condicoes.push({ id_atividade: q.id_atividade });
  }
  if (q.agrup_destino && q.agrup_destino !== "") {
      condicoes.push({ agrup_destino: q.agrup_destino });
  }
  // Agrupamento, como a consulta do desktop (PAGAR.pas, cmbAgrupamento): "gerado" (padrão) = sem os títulos agrupados ou
  // desmembrados em outro título (AGRUP_DESTINO nulo ou 0); "originadores" = só esses; "todos" = sem filtro. Pedido de
  // um grupo (agrup_destino, ação Agrupamento) traz os originadores dele sem o padrão.
  const agrupamento = q.agrupamento || (q.agrup_destino ? "todos" : "gerado");
  if (agrupamento === "gerado") condicoes.push(Sequelize.literal("IFNULL(AGRUP_DESTINO, 0) = 0"));
  else if (agrupamento === "originadores") condicoes.push(Sequelize.literal("AGRUP_DESTINO > 0"));
  if (q.fornecedor && q.fornecedor !== "") {
      condicoes.push({ fornecedor: helper.verificarDecodificarPk(q.fornecedor) });
  }
  if (q.chave_mvto && q.chave_mvto !== "") {
      condicoes.push({ chave_mvto: helper.verificarDecodificarPk(q.chave_mvto) });
  }
  // Aprovação do pagamento; sem 115.23 só os aprovados
  if (q.aprovado === "S" || q.aprovado === "N") {
      condicoes.push({ liberado_pagamento: q.aprovado });
  }
  // Planos financeiros que não entram no resultado (plano_financeiro.TOTAL_RESULT <> 'S'): a listagem mostra todos,
  // como a consulta do desktop (PAGAR.pas). Quem precisa só dos que entram no resultado (painéis) pede
  // incluir_transferencias=N; o filtro fica no banco para o total e a paginação baterem com a lista.
  if (q.incluir_transferencias === "N") {
      literal(`CENTRO_CUSTO NOT IN (SELECT CODIGO FROM ${bancoEmpresa.prefixo()}_principal.plano_financeiro WHERE TOTAL_RESULT <> 'S')`);
  }

  if (typeof q.texto !== "undefined" && q.texto != "") {
    let txt = q.texto;
    if (
      ['"', ",", ".", "+", "-", "*"].includes(txt.substring(txt.length - 1))
    ) {
      condicoes.push({ codigo: helper.verificarDecodificarPk(
        txt.substring(0, txt.length - 1)
      ) });
    } else {
      // Documento, nome/razão social do fornecedor ou, com só números, também o código do título
      const termo = db_financeiro.escape(`%${txt.trim()}%`);
      const codigo = /^\d{1,10}$/.test(txt.trim()) ? ` OR CODIGO = ${Number(txt.trim())}` : "";
      condicoes.push(Sequelize.literal(`(DOCUMENTO LIKE ${termo}${codigo} OR FORNECEDOR IN (SELECT CODIGO FROM ${bancoEmpresa.prefixo()}_publico.cad_forn WHERE RAZAO_SOCIAL LIKE ${termo} OR NOME_FANTASIA LIKE ${termo}))`));
    }
  }

  // Filtro avançado (JSON), contagem para o painel (somente_total=1) e colunas escolhidas na grid (colunas=a,b)
  if (q.avancado) {
    try {
      const compilado = compilar(q.avancado, filtrosPagar.campos(), { permitido: await filtrosPagar.permitido(req) });
      if (compilado.sql) condicoes.push(Sequelize.literal(sqlComValores(compilado, (v) => db_financeiro.escape(v))));
    } catch (erro) {
      if (erro instanceof ErroFiltro) return { erro: { status: 422, message: erro.message, erros: [erro.message] } };
      throw erro;
    }
  }
  return { where, aviso };
}

module.exports.index = async function (req, res) {
  // A lista exige a consulta do contas a pagar, como o GET /:id (antes devolvia os títulos a quem não tinha a 115.01).
  // Quem usa esta lista: Pagamentos, as telas antigas de painel financeiro e a tela inicial antiga de Projetos; nenhum
  // modal de busca de outra tela a usa (conferido em 21/11/2026), então não há modo de busca sem a permissão.
  if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, "consultar contas a pagar", "Consultar (115.01)");
  try {
    const offset =
      typeof req.query.offset === "undefined" ? 0 : parseInt(req.query.offset);
    const limit =
      typeof req.query.limit === "undefined" ? 100 : parseInt(req.query.limit);
    let campo = "codigo";
    let ordem = "desc";

    if (typeof req.query.ordem !== "undefined") {
      const req_ordem = JSON.parse(req.query.ordem);
      if (req_ordem[0].campo) campo = req_ordem[0].campo;
      if (req_ordem[0].ordem) ordem = req_ordem[0].ordem;
    }

    const filtros = await montarFiltros(req, req.query);
    if (filtros.erro) return res.status(filtros.erro.status).json({ message: filtros.erro.message, erros: filtros.erro.erros });
    const { where, aviso } = filtros;
    if (req.query.somente_total === "1") return res.json({ total: await ContasPagar.count({ where }), aviso });
    const catalogoColunas = filtrosPagar.colunas();
    const extras = req.query.colunas ? colunasGrid.colunasValidas(catalogoColunas, req.query.colunas).filter((c) => catalogoColunas[c].sql) : [];
    const direcao = String(ordem).toLowerCase() === "desc" ? "DESC" : "ASC";

    const queryOptions = {
      where: where,
      order: extras.includes(campo) ? [[Sequelize.literal(`\`col_${campo}\``), direcao]] : [[campo, ordem]],
    };
    // Aceite (Mais ações > Dar/Retirar aceite): fora do model, lido junto com as colunas escolhidas
    queryOptions.attributes = { include: [[Sequelize.literal("IF(ACEITE = 'S', 1, 0)"), "aceite"], ...extras.map((c) => [Sequelize.literal(catalogoColunas[c].sql), `col_${c}`])] };

    if (limit !== -1) {
      queryOptions.offset = offset;
      queryOptions.limit = limit;
    }

    let contas_pagar = await ContasPagar.findAll(queryOptions);

    if (contas_pagar.length > 0) {
      // Coletar todos os códigos únicos necessários para associações
      const fornecedoresCodigos = [
        ...new Set(
          contas_pagar
            .map((conta) => conta.fornecedor)
            .filter((codigo) => codigo)
        ),
      ];
      
      // Coletar códigos de filial únicos
      const filiaisCodigos = [
        ...new Set(
          contas_pagar
            .map((conta) => conta.filial)
            .filter((codigo) => codigo)
        ),
      ];

      // Buscar fornecedores
      const fornecedores = await Fornecedor.findAll({
        where: { codigo: fornecedoresCodigos },
      });

      // Buscar filiais (empresas)
      const filiais = await Filial.findAll({
        where: { codigo: filiaisCodigos },
      });

      // Criar mapa para fornecedores
      const fornecedoresMap = fornecedores.reduce((map, fornecedor) => {
        map[fornecedor.codigo] = fornecedor.toJSON();
        return map;
      }, {});

      // Criar mapa para filiais
      const filiaisMap = filiais.reduce((map, filial) => {
        map[filial.codigo] = filial.toJSON();
        return map;
      }, {});

      // Associar fornecedores e filiais às contas
      const contasCompleta = contas_pagar.map((conta) => {
        const contaJson = conta.toJSON();
        
        // Associar fornecedor
        if (conta.fornecedor && fornecedoresMap[conta.fornecedor]) {
          contaJson.fornecedor = fornecedoresMap[conta.fornecedor];
        }
        
        // Associar filial (empresa)
        if (conta.filial && filiaisMap[conta.filial]) {
          contaJson.filial = filiaisMap[conta.filial];
        }
        
        return contaJson;
      });

      // Total de registros e soma dos valores dos filtrados; acréscimo (juros + multa até hoje) de cada título para o
      // totalizador "com acréscimos" dos selecionados, como a barra de status do desktop (PAGAR.pas)
      const [contas_pagar_count, soma, acrescimos] = await Promise.all([
        ContasPagar.count({ where }),
        ContasPagar.sum("valor", { where }),
        acrescimosListagem.calcular(contasCompleta, "tipo_pagamento"),
      ]);
      // Título em moeda: o "Mais ações" mostra a atualização monetária
      const marcas = (await require("../../services/financeiro/indice_titulo").marcas("P", contasCompleta.map((t) => t.codigo))).titulos;
      contasCompleta.forEach((t, i) => { t.acrescimos = acrescimos[i]; Object.assign(t, marcas.get(Number(t.codigo))); });

      res.json({
        total: contas_pagar_count,
        soma_valor: Math.round((Number(soma) || 0) * 100) / 100,
        data: await completarTitulos(contasCompleta),
        aviso,
        // Parâmetro do sistema EXIBIR_NOME_CLI_FOR: R = razão social em destaque, F = nome fantasia
        nome_exibido: (await parametroSistema("EXIBIR_NOME_CLI_FOR")) === "F" ? "F" : "R",
      });
    } else {
      res.json({
        total: 0,
        soma_valor: 0,
        data: [],
        aviso,
      });
    }
  } catch (error) {
    console.error("Erro ao buscar Contas Pagar:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

module.exports.read = async function (req, res) {
  try {
    // Resposta da aprovação (115.16) reaproveita esta leitura sem exigir 115.01
    if (!req._respostaAprovacao && !(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, "consultar contas a pagar", "Consultar (115.01)");
    const contas_pagar = await ContasPagar.findOne({
      where: { codigo: helper.verificarDecodificarPk(req.params.id) },
    });

    // Título de empresa não liberada ou de fornecedor fora da lista do colaborador: como se não existisse
    if (!contas_pagar || !(await filiais.liberada(req, contas_pagar.filial)) || !(await fornecedorColaborador.liberado(req, contas_pagar.fornecedor))) {
      return res
        .status(404)
        .json({ message: "Contas a Pagar não encontrado." });
    }
    // Origem que o usuário não vê (143.07 faturamento / 162.01 manuais): 403 com o caminho da permissão
    if (!req._respostaAprovacao && (await barrarOrigem(req, res, contas_pagar.chave_mvto))) return;

    if (!req._respostaAprovacao && contas_pagar.liberado_pagamento !== "S" && !(await veSemAprovacao(req, contas_pagar.filial))
      && !(await alcada.aprovadorDoTitulo(req.userId, contas_pagar.codigo))) {
      return semPermissao(res, "visualizar pagamentos sem aprovação", "Visualizar pagamento sem aprovação (115.23)");
    }

    // Converter o histórico de Buffer para string
    const contasPagarFormatado = contas_pagar.toJSON();
    
    if (contasPagarFormatado.historico) {
      if (contasPagarFormatado.historico.type === 'Buffer' && Array.isArray(contasPagarFormatado.historico.data)) {
        contasPagarFormatado.historico = Buffer.from(contasPagarFormatado.historico.data).toString('utf8');
      } else if (Buffer.isBuffer(contasPagarFormatado.historico)) {
        contasPagarFormatado.historico = contasPagarFormatado.historico.toString('utf8');
      }
    }

    let filial = null;
    if (contas_pagar.filial) {
      filial = await Filial.findOne({ where: { codigo: contas_pagar.filial } });
    }

    let fornecedor = null;
    if (contas_pagar.fornecedor) {
      fornecedor = await Fornecedor.findOne({ where: { codigo: contas_pagar.fornecedor } });
    }

    let serie = null;
    if (contas_pagar.serie) {
      serie = await Serie.findOne({ where: { codigo: contas_pagar.serie } });
    }

    let tipo_pagamento = null;
    if (contas_pagar.tipo_pagamento) {
      tipo_pagamento = await TipoReceb.findOne({ where: { codigo: contas_pagar.tipo_pagamento } });
    }

    let plano_financeiro = null;
    if (contas_pagar.centro_custo) {
      plano_financeiro = await PlanoFinanceiro.findOne({ where: { codigo: contas_pagar.centro_custo } });
    }

    let centro_custo = null;
    if (contas_pagar.depart) {
      centro_custo = await CentroCusto.findOne({ where: { codigo: contas_pagar.depart } });
    }

    let id_projeto = null;
    if (contas_pagar.id_projeto) {
      id_projeto = await Projeto.findOne({ where: { id_projeto: contas_pagar.id_projeto } });
    }

    let comprador = null;
    if (contas_pagar.comprador) {
      comprador = await Colaborador.findOne({ where: { codigo: contas_pagar.comprador }})
    }

    const contas_pagarCompleto = {
      ...contasPagarFormatado,
      filial: filial ? filial.toJSON() : null,
      fornecedor: fornecedor ? fornecedor.toJSON() : null,
      comprador: comprador ? comprador.toJSON() : null,
      serie: serie ? serie.toJSON() : null,
      tipo_pagamento: tipo_pagamento ? tipo_pagamento.toJSON() : null,
      plano_financeiro: plano_financeiro ? plano_financeiro.toJSON() : null,
      centro_custo: centro_custo ? centro_custo.toJSON() : null,
      id_projeto: id_projeto ? id_projeto.toJSON() : null,
      retrabalho_texto: ((await retrabalhoVinculos.resumo(contas_pagar.retrabalho_id)) || {}).texto || "",
    };

    const [completo] = await completarTitulos([contas_pagarCompleto]);
    res.json(completo);
  } catch (error) {
    console.error("Erro ao buscar Contas Pagar:", error);
    res.status(500).json({ error: "Erro interno no servidor" });
  }
};

/** Corpo de inclusão: tira o que o cadastro não grava (código, aprovação, baixa) e completa as colunas NOT NULL. */
function prepararInclusao(corpo) {
  const dados = { ...corpo };
  delete dados.codigo;
  CAMPOS_APROVACAO.forEach((c) => delete dados[c]);
  CAMPOS_BAIXA.forEach((c) => delete dados[c]);
  dados.data_cadastro = new Date().toISOString().split("T")[0];
  if (dados.id_projeto === "") { dados.id_projeto = null; }
  // Colunas NOT NULL com padrão no banco: o model exige o valor (default não é aplicado pelo Sequelize)
  const hoje = new Date().toISOString().split("T")[0];
  const padroes = { parcial: "N", desconto: 0, juros: 0, chave_mvto: 0, depart: 0, serie: 0, comprador: 0, centro_custo: 0,
    tipo_pagamento: 0, parcela: 1, documento: "", data_lancamento: hoje, valor_pago: 0, competencia: `${hoje.substring(5, 7)}/${hoje.substring(0, 4)}` };
  Object.entries(padroes).forEach(([campo, valor]) => {
    if (dados[campo] === undefined || dados[campo] === null || dados[campo] === "") dados[campo] = valor;
  });
  return dados;
}

module.exports.create = async function (req, res) {
  try {
    if (!(await helper.verificarPermissao(PERMISSAO.novo, req.userId))) return semPermissao(res, "incluir contas a pagar", "Novo (115.02)");

    const dados = prepararInclusao(req.body);

    const erros = await validar(dados, true, req);
    if (erros.length) return respostaValidacao(res, erros);
    const teto = await tetoGastos.conferir(req, [tetoGastos.doTitulo(dados)]);
    if (teto.length) return respostaTeto(res, teto);

    const contas_pagar = await ContasPagar.create(dados);
    await auditoria.registrar(req, { ...LOG, registroId: contas_pagar.codigo, acao: "I", depois: await lerParaLog(contas_pagar.codigo), descricao: `doc. ${contas_pagar.documento || ""}`.trim() });
    res.json(contas_pagar);
  } catch (err) {
    const motivo = erroDeBanco(err);
    if (motivo) return respostaValidacao(res, [motivo]);
    console.error("Erro ao incluir Contas Pagar:", err);
    res.status(500).json({ message: "Erro ao incluir a conta a pagar." });
  }
};

const MAX_PARCELAS = 120;
const TAMANHO_DOCUMENTO = 30; // ct_pagar.DOCUMENTO
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/**
 * Novo pagamento parcelado (botão "Parcelar" do cadastro do desktop, Pagam_Div.pas): os dados comuns em `titulo` e cada
 * parcela em `parcelas` (documento, valor, vencimento, competência e centro de custo próprios). Tudo numa transação: com
 * qualquer erro nada é gravado (422 com a lista, citando a parcela). As parcelas são numeradas de 1 a N na ordem enviada;
 * nascem em aberto e sem aprovação, como o título único, e cada uma vai para o log de auditoria.
 */
module.exports.createParcelado = async function (req, res) {
  try {
    if (!(await helper.verificarPermissao(PERMISSAO.novo, req.userId))) return semPermissao(res, "incluir contas a pagar", "Novo (115.02)");

    const corpo = req.body || {};
    const parcelas = Array.isArray(corpo.parcelas) ? corpo.parcelas : [];
    if (parcelas.length < 2 || parcelas.length > MAX_PARCELAS) {
      return respostaValidacao(res, [`Informe de 2 a ${MAX_PARCELAS} parcelas.`]);
    }

    const comum = prepararInclusao(corpo.titulo || {});
    ["valor", "vencimento", "competencia", "parcela", "documento"].forEach((c) => delete comum[c]);
    const lista = parcelas.map((p, i) => {
      const vencimento = dataOuVazio(p && p.vencimento);
      const competencia = String((p && p.competencia) || "").trim() || (vencimento ? `${vencimento.substring(5, 7)}/${vencimento.substring(0, 4)}` : "");
      const depart = p && p.depart !== undefined && p.depart !== null && p.depart !== "" ? Number(p.depart) || 0 : Number(comum.depart) || 0;
      return { ...comum, parcela: i + 1, documento: String((p && p.documento) || "").trim(), valor: r2(p && p.valor), vencimento, competencia, depart };
    });

    // Dados comuns: as regras do título único, conferidas uma vez com a primeira parcela
    const erros = await validar(lista[0], true, req);
    if (lista[0].retrabalho_id !== undefined) lista.forEach((p) => { p.retrabalho_id = lista[0].retrabalho_id; });
    const exigeCentro = comum.filial ? (await parametroEmpresa(comum.filial, "CENTRO_CUSTO_OBRIGATORIO")) === "S" : false;
    const centros = [...new Set(lista.map((p) => p.depart).filter((d) => d > 0))];
    const existentes = centros.length
      ? new Set((await CentroCusto.findAll({ where: { codigo: centros }, attributes: ["codigo"], raw: true })).map((c) => Number(c.codigo)))
      : new Set();
    lista.forEach((p) => {
      const nome = `Parcela ${p.parcela}`;
      if (!p.documento) erros.push(`${nome}: informe o documento.`);
      else if (p.documento.length > TAMANHO_DOCUMENTO) erros.push(`${nome}: o documento tem mais de ${TAMANHO_DOCUMENTO} caracteres.`);
      if (!(p.valor > 0)) erros.push(`${nome}: informe o valor (maior que zero).`);
      if (!p.vencimento) erros.push(`${nome}: informe o vencimento.`);
      else if (p.parcela > 1 && vencimentos.erro(p.vencimento)) erros.push(`${nome}: ${vencimentos.erro(p.vencimento)}`);
      if (!/^(0[1-9]|1[0-2])\/\d{4}$/.test(p.competencia)) erros.push(`${nome}: competência inválida (use MM/AAAA).`);
      if (p.depart > 0 && !existentes.has(p.depart)) erros.push(`${nome}: centro de custo ${p.depart} não encontrado.`);
      else if (!p.depart && exigeCentro && p.parcela > 1) erros.push(`${nome}: informe o centro de custo (obrigatório nesta empresa).`);
    });
    if (erros.length) return respostaValidacao(res, [...new Set(erros)]);
    // Teto de gastos por competência das parcelas (o "Parcelar" do desktop não conferia)
    const teto = await tetoGastos.conferir(req, lista.map(tetoGastos.doTitulo));
    if (teto.length) return respostaTeto(res, teto);

    const codigos = [];
    await db_financeiro.transaction(async (transaction) => {
      for (const dados of lista) {
        const titulo = await ContasPagar.create(dados, { transaction });
        codigos.push(titulo.codigo);
      }
    });
    for (let i = 0; i < codigos.length; i++) {
      await auditoria.registrar(req, { ...LOG, registroId: codigos[i], acao: "I", depois: await lerParaLog(codigos[i]),
        descricao: `doc. ${lista[i].documento} (parcela ${i + 1} de ${codigos.length})` });
    }
    res.json({ codigos, quantidade: codigos.length, total: r2(lista.reduce((s, p) => s + p.valor, 0)) });
  } catch (err) {
    const motivo = erroDeBanco(err);
    if (motivo) return respostaValidacao(res, [motivo]);
    console.error("Erro ao incluir Contas Pagar parcelado:", err);
    res.status(500).json({ message: "Erro ao incluir as parcelas do pagamento. Nenhuma parcela foi gravada." });
  }
};

module.exports.update = async function (req, res) {
  const id = req.params.id;
  try {
    if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, "alterar contas a pagar", "Alterar (115.03)");

    const codigo = helper.verificarDecodificarPk(id);
    const foundItem = await ContasPagar.findOne({ where: { codigo } });
    if (!foundItem || !(await filiais.liberada(req, foundItem.filial))) {
      return res.status(404).json({ message: `Contas Pagar ${id} não encontrado.` });
    }

    const dados = { ...req.body };
    delete dados.codigo;
    CAMPOS_APROVACAO.forEach((c) => delete dados[c]);
    // Título gerado por faturamento continua vinculado à nota (CHAVE_MVTO não é alterado pela tela)
    if (Number(foundItem.chave_mvto) > 0 || dados.chave_mvto === undefined || dados.chave_mvto === null || dados.chave_mvto === "") {
      delete dados.chave_mvto;
    }

    CAMPOS_BAIXA.forEach((c) => delete dados[c]);
    if (dados.id_projeto === "") { dados.id_projeto = null; }
    // Sem centro de custo: 0, como o desktop (a coluna não aceita nulo)
    if (dados.depart === "" || dados.depart === null) { dados.depart = 0; }

    const erros = await validar(dados, false, req, foundItem.toJSON());
    if (erros.length) return respostaValidacao(res, erros);
    // Teto de gastos só quando muda o valor ou o que define o teto; o próprio título sai do consumido
    const atual = foundItem.toJSON();
    const mudou = (c) => dados[c] !== undefined && String(dados[c] ?? "") !== String(atual[c] ?? "");
    if (CAMPOS_TETO.some(mudou)) {
      const teto = await tetoGastos.conferir(req, [tetoGastos.doTitulo({ ...atual, ...dados })], { ignorar: [codigo] });
      if (teto.length) return respostaTeto(res, teto);
    }

    const antes = await lerParaLog(codigo);
    // Valor do título mudou: o rateio é refeito pelos percentuais, a última linha com a diferença (services/financeiro/rateio.js)
    let recalculo = null;
    await db_financeiro.transaction(async (transaction) => {
      await foundItem.update(dados, { transaction });
      if (dados.valor !== undefined && Math.abs((Number(dados.valor) || 0) - (Number(antes && antes.valor) || 0)) > 0.004) {
        recalculo = await rateioServico.recalcular(transaction, "P", codigo);
      }
    });
    await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: "A", antes, depois: await lerParaLog(codigo), descricao: `doc. ${foundItem.documento || ""}`.trim() });
    if (recalculo) await auditoria.registrar(req, recalculo.log);
    res.send({ message: `Contas Pagar ${id} atualizado.` });
  } catch (err) {
    const motivo = erroDeBanco(err);
    if (motivo) return respostaValidacao(res, [motivo]);
    console.error("Erro detalhado na atualização:", err);
    res.status(500).send({ message: "Erro na atualização do Contas Pagar " + id });
  }
};

// Exclusão tudo ou nada: se algum título não puder ser excluído, nenhum é.
// Título de pagamento de comissões (financeiro.contas_comis, gerado pelo Gerenciador de comissões do desktop ou do SAX
// Web): como o desktop (PAGAR.pas 2106-2153), as comissões voltam para "sem pagamento" (COMIS_PAGA = 0, DATA_PGTO zerada)
// e os vínculos são apagados na mesma transação. Se o pagamento gerou outros títulos que não estão na exclusão, nada é
// excluído (409 com a lista): excluir só uma parcela deixaria as comissões sem pagamento e as outras parcelas a pagar.
module.exports.delete = async function (req, res) {
  const id = req.params.id;
  try {
    if (!(await helper.verificarPermissao(PERMISSAO.excluir, req.userId))) return semPermissao(res, "excluir contas a pagar", "Excluir (115.04)");

    const list_ids = [...new Set(String(id).split(",").map((v) => Number(helper.verificarDecodificarPk(v.trim()))).filter((v) => v > 0))];
    if (!list_ids.length) return res.status(422).json({ message: "Informe os títulos a excluir." });

    const titulos = await ContasPagar.findAll({ where: { codigo: { [Op.in]: list_ids } }, raw: true });
    const faltando = list_ids.filter((c) => !titulos.some((t) => Number(t.codigo) === c));
    if (faltando.length) return res.status(404).json({ message: `Título(s) não encontrado(s): ${faltando.join(", ")}. Nada foi excluído.` });
    // Empresa não liberada: como se não existisse
    for (const t of titulos) {
      if (!(await filiais.liberada(req, t.filial))) return res.status(404).json({ message: `Título(s) não encontrado(s): ${t.codigo}. Nada foi excluído.` });
    }

    // Baixado, com lançamento em conta, em remessa de pagamento ou gerado por faturamento (services/financeiro/contas_pagar.js)
    const impedimentos = await ContasPagarService.bloqueiosExclusao(list_ids);
    const bloqueados = titulos.filter((t) => impedimentos.has(Number(t.codigo)))
      .map((t) => ({ codigo: t.codigo, documento: t.documento, motivo: impedimentos.get(Number(t.codigo)).join("; ") }));
    if (bloqueados.length) {
      return res.status(409).json({
        message: `Nenhum título foi excluído. Não podem ser excluídos:<br>${bloqueados.map((b) => `- ${b.codigo} (doc. ${b.documento}): ${b.motivo}`).join("<br>")}`,
        bloqueados,
      });
    }

    // Pagamento de comissões: o pagamento inteiro (todos os títulos e comissões ligados) precisa estar na exclusão
    // Lote contábil do título (o da criação): encerrado ou de competência encerrada impede; o aberto sai junto, como no desktop
    const contabilPagar = require("../../services/financeiro/baixa/pagar_contabil");
    try {
      await contabilPagar.conferirNoEstorno(null, "Um dos títulos", [], list_ids);
    } catch (erro) {
      if (erro.status !== 409) throw erro;
      return res.status(409).json({ message: `Nenhum título foi excluído. ${erro.message.replace("a baixa não pode ser estornada", "o título não pode ser excluído")}` });
    }

    const comissaoPagamento = require("../../services/vendas/comissao_pagamento");
    const pagamento = await comissaoPagamento.pagamento(null, { titulos: list_ids });
    const outros = pagamento.titulos.filter((c) => !list_ids.includes(c));
    if (outros.length) {
      return res.status(409).json({
        message: `Nenhum título foi excluído. Estes títulos são pagamento de comissões que também gerou os títulos ${outros.join(", ")}: exclua todos juntos ou use Vendas &gt; Comissões &gt; Gerenciador de comissões &gt; Estornar pagamento.`,
        titulos_do_pagamento: pagamento.titulos,
      });
    }
    const comissoesAntes = pagamento.comissoes;

    // Tarefas ligadas aos títulos: a tela confirma antes (?tarefas=1) e elas saem junto
    const comTarefas = await tarefasTitulo.confirmacaoDaExclusao(req, "G", list_ids);
    if (comTarefas) return res.status(409).json(comTarefas);

    const antes = new Map();
    for (const c of list_ids) antes.set(c, await lerParaLog(c));
    let estornadas = 0;
    let tarefas = null;
    let lotesExcluidos = [];
    await db_financeiro.transaction(async (transaction) => {
      tarefas = await tarefasTitulo.excluir(req, list_ids, transaction, "G");
      if (pagamento.titulos.length) estornadas = await comissaoPagamento.estornarComissoes(transaction, pagamento);
      // Exclui também rateio, históricos, alçada e remessa não enviada do título (services/financeiro/contas_pagar.js)
      await ContasPagarService.excluir(list_ids, transaction);
      lotesExcluidos = await contabilPagar.excluirNoEstorno(transaction, await contabilPagar.conferirNoEstorno(transaction, "Um dos títulos", [], list_ids));
    });
    for (const l of lotesExcluidos) await auditoria.logDesktop(req, "3", `LOTE CONTÁBIL ${l.id} EXCLUÍDO - VIA EXCLUSÃO DE PAGAMENTO - Cód.: ${list_ids.join(", ")}`);
    for (const c of list_ids) {
      const registro = antes.get(c);
      await auditoria.registrar(req, { ...LOG, registroId: c, acao: "E", antes: registro, descricao: `doc. ${(registro && registro.documento) || ""}`.trim() });
    }
    await tarefas.concluir();
    // Log de cada comissão estornada (mesma tabela e rótulos do Gerenciador de comissões)
    const textoTitulos = pagamento.titulos.join(", ");
    for (const c of comissoesAntes) {
      await auditoria.registrar(req, {
        tabela: "comis_pgto", entidade: "Comissão", registroId: c.id, acao: "A",
        descricao: `vendedor ${c.vendedor}, faturamento ${c.numero_nf || c.nota} - estorno pela exclusão do título a pagar`,
        rotulos: { comissao_paga: "Comissão paga", data_pgto: "Pagamento gerado em", titulos_pagar: "Títulos a pagar" },
        // Valores em R$ e datas dd/mm/aaaa, como no log do gerenciador
        antes: { comissao_paga: comissaoPagamento.reaisLog(c.comissao_paga), data_pgto: comissaoPagamento.dataLog(c.data_pgto), titulos_pagar: textoTitulos },
        depois: { comissao_paga: comissaoPagamento.reaisLog(0), data_pgto: "", titulos_pagar: "" },
      });
    }
    res.send({
      message: `Contas Pagar(s) ${list_ids.join(", ")} removido(s).${comissoesAntes.length ? ` O pagamento de ${comissoesAntes.length} comissão(ões) foi estornado.` : ""}`,
      excluidos: list_ids, comissoes_estornadas: comissoesAntes.map((c) => c.id), linhas_comissao: estornadas,
    });
  } catch (err) {
    const msg = String((err && err.parent && err.parent.sqlMessage) || (err && err.message) || "");
    // Gatilho de ct_pagar (título enviado ao banco numa remessa): a mensagem do banco vai para a tela
    if (err && err.original && err.original.sqlState === "45000") return res.status(409).json({ message: err.original.sqlMessage || msg });
    if (/foreign key constraint fails/i.test(msg)) {
      return res.status(409).json({ message: "Nenhum título foi excluído: algum deles ainda é usado em outra tabela do sistema." });
    }
    console.error("Erro ao excluir Contas Pagar:", err);
    res.status(500).send({ message: "Erro na remoção do(s) Contas Pagar(s) " + id + ". Nada foi excluído." });
  }
};

// PUT /contas_pagar/:id/aprovacao { aprovado: true|false } — 115.16 Aprovar pagamento
module.exports.aprovacao = async function (req, res) {
  try {
    if (!(await helper.verificarPermissao(PERMISSAO.aprovar, req.userId))) return semPermissao(res, "aprovar pagamentos", "Aprovar pagamento (115.16)");
    const aprovado = req.body ? req.body.aprovado : undefined;
    const valor = aprovado === true || aprovado === "true" || aprovado === "S" ? true : (aprovado === false || aprovado === "false" || aprovado === "N" ? false : null);
    if (valor === null) return respostaValidacao(res, ["Informe aprovado: true ou false."]);

    const codigo = Number(helper.verificarDecodificarPk(req.params.id));
    const antes = await lerParaLog(codigo);
    if (!antes) return res.status(404).json({ message: `Título ${req.params.id} não encontrado.` });
    // Título na aprovação por alçada: a liberação é da cadeia (Aprovação de pagamentos), não deste botão
    if (await require("../../services/financeiro/alcada/motor").lerAprovacao(codigo)) {
      return res.status(409).json({ message: "Este título está na aprovação por alçada: a liberação é feita pela cadeia de aprovação (aplicativo ou Pagamentos > Mais ações > Aprovação por alçada)." });
    }
    if (!valor && ContasPagarService.baixado(antes)) {
      return res.status(409).json({ message: "O título já está baixado; a aprovação não pode ser retirada." });
    }

    if ((antes.liberado_pagamento === "S") !== valor) {
      await ContasPagarService.aprovar({ codigos: [codigo], aprovado: valor, usuarioId: req.userId });
      const depois = await lerParaLog(codigo);
      await auditoria.registrar(req, {
        ...LOG, registroId: codigo, acao: "A", antes, depois,
        descricao: `doc. ${antes.documento || ""} - ${valor ? "pagamento aprovado" : "aprovação retirada"}`,
      });
    }
    req._respostaAprovacao = true;
    return module.exports.read(req, res);
  } catch (err) {
    console.error("Erro ao aprovar Contas Pagar:", err);
    res.status(500).json({ message: "Erro ao gravar a aprovação do pagamento." });
  }
};

// Regras do cadastro reaproveitadas pela importação de contas a pagar (contas_pagar_importacao.js)
module.exports._cadastro = { validar, lerParaLog, erroDeBanco, LOG, PERMISSAO, CAMPOS_APROVACAO, CAMPOS_BAIXA };
// Alteração dinâmica dos pagamentos (contas_pagar_alteracao.js): mesmos filtros e visibilidade da listagem
module.exports.montarFiltros = montarFiltros;
module.exports.condicoesVisibilidade = condicoesVisibilidade;
module.exports.veSemAprovacao = veSemAprovacao;
module.exports.condicaoOrigem = condicaoOrigem;
module.exports.barrarOrigem = barrarOrigem;
module.exports.origemVisivel = origemVisivel;
module.exports.CAMINHO_PERMISSAO = CAMINHO_PERMISSAO;
