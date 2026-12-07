/*
 * Regras puras do lançamento direto em conta movimento (CADMOVCONTAS.pas, btnGravarClick): só conferem e normalizam o
 * que a tela mandou, sem banco. A conferência no banco (conta liberada, plano operacional, centro, projeto) e as
 * permissões ficam em ./index.js.
 */

const { dataIso, valorEmReais, codigo, LIMITES: LIMITES_TRANSFERENCIA } = require('../transferencia_contas/regras');

const LIMITES = { historico: LIMITES_TRANSFERENCIA.historico, valor: LIMITES_TRANSFERENCIA.valor };
const TIPOS = { C: 'Crédito (entrada)', D: 'Débito (saída)' };

const texto = (v) => String(v ?? '').replace(/\0/g, '').replace(/\r\n?/g, '\n').trim();
const preenchido = (v) => v !== undefined && v !== null && String(v).trim() !== '' && String(v).trim() !== '0';

/** Competência "MM/AAAA" válida (aceita "M/AAAA" e "AAAA-MM"); vazio quando inválida. */
function competencia(v) {
	const s = String(v ?? '').trim();
	const br = /^(\d{1,2})\/(\d{4})$/.exec(s);
	const iso = /^(\d{4})-(\d{2})$/.exec(s);
	const [mes, ano] = br ? [Number(br[1]), br[2]] : iso ? [Number(iso[2]), iso[1]] : [0, ''];
	return mes >= 1 && mes <= 12 && ano > '1900' ? `${String(mes).padStart(2, '0')}/${ano}` : '';
}

/** Competência do desktop ao sair da data: o mês/ano da data do lançamento. */
const competenciaDaData = (iso) => (iso ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

/** Sem a 120.12, conciliar só no mês atual ou adiante (StartOfTheMonth(data) < StartOfTheMonth(hoje) barra). */
const mesAnterior = (data, hoje) => String(data).slice(0, 7) < String(hoje).slice(0, 7);

/**
 * Confere o pedido da tela na ordem do desktop. Devolve { dados, problemas } — problemas é a lista de mensagens (422)
 * e dados vem normalizado: { conta, tipo, valor, data, competencia, plano, centro, projeto, atividade, historico, conciliar }.
 * Competência em branco vira a da data (como o desktop preenche ao sair da data).
 */
function normalizar(body = {}) {
	const problemas = [];
	const data = dataIso(body.data);
	const dados = {
		conta: codigo(body.conta),
		tipo: String(body.tipo ?? '').trim().toUpperCase(),
		valor: valorEmReais(body.valor),
		data,
		competencia: preenchido(body.competencia) ? competencia(body.competencia) : competenciaDaData(data),
		plano: codigo(body.plano),
		centro: codigo(body.centro),
		projeto: codigo(body.projeto),
		atividade: codigo(body.atividade),
		historico: texto(body.historico),
		conciliar: body.conciliar === true || ['S', 's', '1', 'true'].includes(String(body.conciliar ?? '')),
	};
	if (!dados.conta) problemas.push('Informe a conta movimento.');
	if (!TIPOS[dados.tipo]) problemas.push('Escolha se o lançamento é de crédito (entrada) ou débito (saída).');
	if (Number.isNaN(dados.valor) || !(dados.valor > 0)) problemas.push('Informe um valor maior que zero.');
	else if (dados.valor > LIMITES.valor) problemas.push(`O valor não pode passar de R$ ${LIMITES.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.`);
	if (!dados.data) problemas.push('Informe uma data do lançamento válida.');
	if (!dados.competencia) problemas.push('Informe uma competência válida (MM/AAAA).');
	if (!dados.plano) problemas.push('Informe o plano financeiro.');
	if (preenchido(body.centro) && !dados.centro) problemas.push('Centro de custo inválido.');
	if (preenchido(body.projeto) && !dados.projeto) problemas.push('Projeto inválido.');
	if (preenchido(body.atividade) && !dados.atividade) problemas.push('Atividade inválida.');
	if (dados.atividade && !dados.projeto) problemas.push('Escolha o projeto da atividade.');
	if (dados.historico.length > LIMITES.historico) problemas.push(`O histórico pode ter até ${LIMITES.historico} caracteres (tem ${dados.historico.length}).`);
	if (Number.isNaN(dados.valor)) dados.valor = 0;
	return { dados, problemas };
}

/** Texto do Cad.Log('1', ...) do desktop: "MOVIMENTO DE CONTAS 123/C, conta = 5, valor = (125040/100), data movimento = 02/12/2026". */
function textoLog({ id, tipo, conta, valor, data }) {
	const dataBr = String(data).slice(0, 10).split('-').reverse().join('/');
	return `MOVIMENTO DE CONTAS ${id}/${tipo}, conta = ${conta}, valor = (${Math.round(Number(valor) * 100)}/100), data movimento = ${dataBr}`;
}

module.exports = { LIMITES, TIPOS, normalizar, competencia, competenciaDaData, mesAnterior, textoLog };
