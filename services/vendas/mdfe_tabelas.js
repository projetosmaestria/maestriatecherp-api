/*
 * Tabelas de domínio da consulta de MDF-e (SAX desktop: _Shared/uConsMDFe.pas e VENDAS/form_cadastro/
 * u_cadastroMDFE.pas). Usadas pelo service, pelos filtros/colunas da listagem e devolvidas à tela.
 */

// Situação do MDF-e (cad_mdfe.situacao_mdfe)
const SITUACOES = {
	N: 'Não transmitido',
	P: 'Pendente de transmissão',
	T: 'Transmitido (aguardando a SEFAZ)',
	R: 'Rejeitado',
	A: 'Autorizado',
	E: 'Encerrado',
	D: 'Denegado',
	C: 'Cancelado',
};

// Situações com protocolo na SEFAZ: têm XML para baixar e nunca são excluídas
const COM_XML = ['A', 'E', 'C', 'D'];
// Únicas situações que podem ser excluídas (e só sem protocolo)
const EXCLUIVEIS = ['N', 'R'];

// Textos como o desktop mostra na grade (uConsMDFe.pas, ExibirDados)
const TRANSPORTADORES = { 1: 'Transportadora', 2: 'Próprio', 3: 'Transporte de cargas (CT-e)' };
const UNIDADES_CARGA = { 1: 'Container', 2: 'ULD', 3: 'Pallet', 4: 'Outros' };
// tipo_transporte é o modal do MDF-e (a transmissão usa StrToModal: 1 rodoviário, 2 aéreo, 3 aquaviário, 4 ferroviário); o
// Gerenciador do desktop mostrava os textos da unidade de transporte, que não é o que vai para a SEFAZ. 7 aparece em dados antigos.
const TRANSPORTES = { 1: 'Rodoviário', 2: 'Aéreo', 3: 'Aquaviário', 4: 'Ferroviário', 7: 'Outros' };
const EMITENTES = { 1: 'Prestador de serviço de transporte', 2: 'Transportador de carga própria' };
const CARROCERIAS = { '00': 'Não aplicável', '01': 'Aberta', '02': 'Fechada/baú', '03': 'Granelera', '04': 'Porta container', '05': 'Sider' };
const RODADOS = { '01': 'Truck', '02': 'Toco', '03': 'Cavalo mecânico', '04': 'Van', '05': 'Utilitário', '06': 'Outros' };
const AMBIENTES = { 1: 'Produção', 2: 'Homologação' };
const PROPRIETARIOS = { 0: 'TAC agregado', 1: 'TAC independente', 2: 'Outros' };

// UF pelo código IBGE (cad_mdfe_trajeto.codigo_uf)
const UF_IBGE = {
	11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB',
	26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA', 31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS', 50: 'MS',
	51: 'MT', 52: 'GO', 53: 'DF',
};

/** Expressão CASE do SQL para traduzir um código (as chaves e os textos são fixos, nada vem da tela). */
const casos = (coluna, mapa, senao = "''") => `(CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE ${senao} END)`;
/** Lista { valor, texto } para selects e filtros. */
const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

module.exports = {
	SITUACOES, COM_XML, EXCLUIVEIS, TRANSPORTADORES, UNIDADES_CARGA, TRANSPORTES, EMITENTES, CARROCERIAS, RODADOS, AMBIENTES,
	PROPRIETARIOS, UF_IBGE, casos, opcoes,
};
