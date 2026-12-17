const { ErroCobranca } = require('../comum');

/*
 * Bancos do motor de cobrança: cada perfil é um módulo com os dados e as funções puras do banco (nosso número, tabela
 * de ocorrências → evento normalizado) e, quando o banco tem API, o adaptador (criarCliente) com a mesma interface:
 * registrar, consultar, alterar, baixar, segundaVia, solicitarMovimentacao/situacaoMovimentacao/arquivoMovimentacao,
 * cadastrarWebhook/consultarWebhooks... Banco novo = um arquivo aqui, sem mexer no núcleo.
 */
const PERFIS = {
	'077': require('./inter'),
	104: require('./caixa'),
	133: require('./cresol'),
	237: require('./bradesco'),
	341: require('./itau'),
	748: require('./sicredi'),
	756: require('./sicoob'),
};

function perfil(codigo) {
	const p = PERFIS[String(codigo || '').replace(/\D/g, '').slice(0, 3)];
	if (!p) throw new ErroCobranca(422, `O banco ${codigo} ainda não tem cobrança registrada pelo MaestriaTech.`);
	return p;
}

const disponiveis = () => Object.values(PERFIS).map((p) => ({ codigo: p.codigo, nome: p.nome, capacidades: p.capacidades, rotulo_numero_cliente: p.rotuloNumeroCliente || '' }));

module.exports = { perfil, disponiveis };
