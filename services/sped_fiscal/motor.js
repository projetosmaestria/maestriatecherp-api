const leiaute = require('./leiaute');
const { Escritor } = require('./escritor');
const { Referencias, coletarDoEspelho } = require('./referencias');
const bloco0 = require('./bloco0');

/*
 * SPED Fiscal: montagem do arquivo (parte 2a da etapa 2, docs/sped_fiscal/motor.md). Só leitura: não grava nada.
 *
 * Nesta parte saem o bloco 0 e o bloco B (B001 com IND_DAD 1 e B990: a empresa não é do DF) e os demais blocos vazios
 * (C, D, E, G, H, K e 1 só com abertura e encerramento) e o bloco 9; as referências do bloco 0 vêm do espelho fiscal do
 * período (referencias.coletarDoEspelho). Na parte 2b os blocos C e D passam a ser montados aqui, antes do bloco 0,
 * chamando o coletor de referências; na 2c entram E, H e 1, a gravação em sped_geracao e o arquivo em disco.
 *
 * ctx = { filial, ano, mes, opcoes: { finalidade, perfil, apuracaoIpi, clasEstabInd, contador, notasServico } }
 * Opcional: ctx.leiaute (já carregado; padrão: o do banco pela data inicial) e ctx.ref (referências já coletadas).
 */

const doisDig = (n) => String(n).padStart(2, '0');

function periodo(ano, mes) {
	const a = Number(ano);
	const m = Number(mes);
	if (!Number.isInteger(a) || a < 2009 || !Number.isInteger(m) || m < 1 || m > 12) throw new Error('Período inválido.');
	const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
	return { dtIni: `${a}-${doisDig(m)}-01`, dtFin: `${a}-${doisDig(m)}-${doisDig(ultimo)}` };
}

async function gerarParcial(ctx) {
	const { filial, ano, mes, opcoes = {} } = ctx;
	const { dtIni, dtFin } = periodo(ano, mes);
	const lay = ctx.leiaute || await leiaute.doPeriodo(dtIni);
	let ref = ctx.ref;
	let resumo = null;
	if (!ref) ({ ref, resumo } = await coletarDoEspelho({ filial, dtIni, dtFin, opcoes }, new Referencias()));
	const b0 = await bloco0.montar({ filial, dtIni, dtFin, codVer: lay.codVer, opcoes }, ref);
	const escritor = new Escritor(lay);
	escritor.bloco('0', b0.registros);
	escritor.bloco('B', []);
	const arquivo = escritor.finalizar();
	return { dtIni, dtFin, codVer: lay.codVer, ...arquivo, avisos: b0.avisos, resumo, registros: b0.registros };
}

module.exports = { gerarParcial, periodo };
