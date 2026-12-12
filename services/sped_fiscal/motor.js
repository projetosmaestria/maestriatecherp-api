const leiaute = require('./leiaute');
const { Escritor } = require('./escritor');
const { Referencias } = require('./referencias');
const espelho = require('./espelho');
const bloco0 = require('./bloco0');
const blocoC = require('./blocoC');
const blocoD = require('./blocoD');

/*
 * SPED Fiscal: montagem do arquivo (etapa 2, docs/sped_fiscal/motor.md). Só leitura: não grava nada.
 *
 * Parte 2b: lê o espelho fiscal do período (espelho.ler), monta os blocos C e D (que citam participantes, itens,
 * unidades, naturezas e textos no coletor de referências) e só então o bloco 0, com o que foi citado. Saem os blocos
 * 0, B (B001 com IND_DAD 1: a empresa não é do DF), C, D, os blocos E, G, H, K e 1 vazios (só abertura e
 * encerramento; E, H e 1 entram na parte 2c) e o bloco 9.
 *
 * ctx = { filial, ano, mes, opcoes }; opções (padrões em blocoC.OPCOES_PADRAO): finalidade, perfil, apuracaoIpi,
 *   clasEstabInd, contador, notasServico, regimeST, gerarC176, gerarC101, gerarC120, documentosReferenciados,
 *   creditoPresumido, denegadas, informarPisCofins.
 * Opcional: ctx.leiaute (já carregado; padrão: o do banco pela data inicial) e ctx.dados (espelho já lido; testes).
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
	const { filial, ano, mes } = ctx;
	const opcoes = { ...blocoC.OPCOES_PADRAO, ...(ctx.opcoes || {}) };
	const { dtIni, dtFin } = periodo(ano, mes);
	const lay = ctx.leiaute || await leiaute.doPeriodo(dtIni);
	const base = { filial, dtIni, dtFin, codVer: lay.codVer, opcoes };
	const dados = ctx.dados || await espelho.ler(base);
	const ref = new Referencias();
	const c = blocoC.montar(base, dados, ref);
	const d = blocoD.montar(base, c.grupos, dados, ref);
	const b0 = await bloco0.montar(base, ref);
	const escritor = new Escritor(lay);
	escritor.bloco('0', b0.registros);
	escritor.bloco('B', []);
	escritor.bloco('C', c.registros);
	escritor.bloco('D', d.registros);
	const arquivo = escritor.finalizar();
	return {
		dtIni, dtFin, codVer: lay.codVer, ...arquivo,
		avisos: [...b0.avisos, ...c.avisos, ...d.avisos],
		resumo: { ...c.resumo, ...d.resumo },
		registros: [...b0.registros, ...c.registros, ...d.registros],
	};
}

module.exports = { gerarParcial, periodo };
