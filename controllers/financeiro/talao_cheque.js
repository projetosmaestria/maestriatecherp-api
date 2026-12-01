const helper = require("../../utils/helper.util");
const filiais = require("../../utils/filiais_usuario");
const auditoria = require("../../utils/auditoria");
const talao = require("../../services/financeiro/talao_cheque");

/*
 * Financeiro > Cadastros > Talões de cheques: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/financeiro/talao_cheque.js.
 */

const PERMISSAO = "109.01";
const CAMINHO_PERMISSAO = "Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 109 - Talão de cheques &gt; Marcar Acessar (109.01)";
const STATUS_DO_ERRO = { invalido: 422, conta_indisponivel: 422, repetidos: 409 };
const LOTE_AUDITORIA = 25;

const LOG = {
  tabela: "che_emit",
  entidade: "Cheque emitido",
  rotulos: { num_cheque: "Número do cheque", conta: "Conta", data_talao: "Data de cadastro", situacao: "Situação" },
};

/** 403 com o caminho da permissão; null quando o usuário pode usar a tela. */
async function barrarSemPermissao(req, res) {
  if (await helper.verificarPermissao(PERMISSAO, req.userId)) return null;
  return res.status(403).json({
    message: `Você não tem permissão para cadastrar talões de cheques.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO}</small>`,
    permissao: PERMISSAO,
  });
}

/** Quem é o usuário para a regra das contas (supervisor/restrito usam todas as contas das empresas liberadas). */
async function acessoDoUsuario(req) {
  return {
    usuario: Number(req.userId) || 0,
    todos: helper.ehSupervisor(req.supervisor) || !!req.restrito,
    condicaoFilial: await filiais.condicao(req, "C.FILIAL"),
  };
}

function responderErro(res, erro, contexto) {
  if (erro instanceof talao.ErroTalao) {
    return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
  }
  console.error(`Talão de cheques: erro ao ${contexto}:`, erro);
  return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Um log de inclusão por cheque, em lotes para não segurar a resposta com centenas de gravações em fila. */
async function registrarInclusoes(req, { conta, data, cheques }) {
  const nomeConta = `${conta.codigo} - ${conta.nome}`;
  for (let inicio = 0; inicio < cheques.length; inicio += LOTE_AUDITORIA) {
    await Promise.all(cheques.slice(inicio, inicio + LOTE_AUDITORIA).map((cheque) => auditoria.registrar(req, {
      ...LOG,
      registroId: cheque.codigo,
      acao: "I",
      depois: { num_cheque: cheque.numero, conta: nomeConta, data_talao: data, situacao: "Aberto" },
      descricao: `talão da conta ${conta.nome}, nº ${cheque.numero}${cheque.repetido ? " (número repetido)" : ""}`,
    })));
  }
}

/** GET /talao_cheque/contas — contas que podem receber talão (modal de busca da tela). */
module.exports.contas = async function (req, res) {
  try {
    if (await barrarSemPermissao(req, res)) return;
    const limite = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const resultado = await talao.contasDisponiveis({
      ...(await acessoDoUsuario(req)),
      texto: req.query.texto,
      limite,
      deslocamento: Math.max(parseInt(req.query.offset, 10) || 0, 0),
    });
    res.json(resultado);
  } catch (erro) {
    responderErro(res, erro, "carregar as contas");
  }
};

/** GET /talao_cheque/previa?conta=&primeiro=&ultimo=&data= — folhas do talão, marcando as já cadastradas. */
module.exports.previa = async function (req, res) {
  try {
    if (await barrarSemPermissao(req, res)) return;
    res.json(await talao.previa(req.query, await acessoDoUsuario(req)));
  } catch (erro) {
    responderErro(res, erro, "listar os cheques do talão");
  }
};

/** POST /talao_cheque — grava o talão (tudo ou nada). Números repetidos exigem confirmar_repetidos = true. */
module.exports.create = async function (req, res) {
  try {
    if (await barrarSemPermissao(req, res)) return;
    const corpo = req.body || {};
    const confirmarRepetidos = corpo.confirmar_repetidos === true || corpo.confirmar_repetidos === "S";
    const gravado = await talao.gravar(corpo, await acessoDoUsuario(req), { confirmarRepetidos });
    await registrarInclusoes(req, gravado);
    const quantidade = gravado.cheques.length;
    res.status(201).json({
      message: `${quantidade} cheque(s) cadastrado(s) na conta ${gravado.conta.nome}.`,
      quantidade,
      cheques: gravado.cheques.map((cheque) => ({ ...cheque, codigo: helper.verificarCodificarPk(cheque.codigo) })),
    });
  } catch (erro) {
    responderErro(res, erro, "gravar o talão de cheques");
  }
};
