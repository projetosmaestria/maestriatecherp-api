const leiaute = require('./leiaute');
const leitura = require('./leitura');
const documentos = require('./documentos');
const blocos = require('./blocos');
const bloco0 = require('./bloco0');
const totais = require('./totais');
const { Contas } = require('./contas');
const { REGIME } = require('./regras');
const { Escritor } = require('../sped_fiscal/escritor');
const { Referencias } = require('../sped_fiscal/referencias');
const { periodo } = require('../sped_fiscal/motor');

/*
 * SPED PIS/COFINS (EFD-Contribuições): montagem do arquivo (etapa 5, docs/sped_contribuicoes/02_motor.md). Só leitura.
 *
 * Um arquivo por raiz do CNPJ. Lê o espelho de cada estabelecimento, separa as notas pelo CST dos itens (documentos.js),
 * monta os blocos A, C e D (blocos.js) e, por último, o bloco 0, com o que cada estabelecimento citou. Nesta entrega os blocos
 * F, I, M e 1 saem sem dados: a apuração (M), os lançamentos digitados (F) e o saldo de créditos (1) são da entrega 2. Por
 * isso o arquivo ainda NÃO serve para entregar, e o resultado leva `completo: false`.
 *
 * ctx = { filial, ano, mes, opcoes }; opções:
 *   regime '1' | '2' | '3' (padrão: lucro real = 1, presumido = 2), apropriacao '2' rateio (padrão) | '1' direta,
 *   finalidade '0' | '1' e reciboAnterior, atividade, contador (como no SPED Fiscal),
 *   contas { receita, credito, cfop } e dispensaEcd (contas.js),
 *   naturezas { '<nota>|<item>' ou '<nota>': natureza } (decisão 6), fretes { '<nota>': { indNatFrt, cst } } (decisão 7).
 * Opcional (testes): ctx.leiaute, ctx.dados (o de leitura.ler).
 */

const texto = (v) => String(v ?? '').trim();

/** Regime de apuração da pessoa jurídica: a opção ou o lucro do cadastro da matriz. */
function regimeDaEmpresa(matriz, opcoes, bloqueios) {
	const simples = ['S', 'SE'].includes(texto(matriz.REGIME_TRIBUT).toUpperCase());
	if (simples) bloqueios.push({ reg: '0110', chave: `empresa ${matriz.FILIAL}`, mensagem: 'Empresa do Simples Nacional: não entrega o SPED PIS/COFINS.' });
	const opcao = texto(opcoes.regime);
	if (Object.values(REGIME).includes(opcao)) return opcao;
	const lucro = texto(matriz.LUCRO).toUpperCase();
	if (!simples && !['P', 'R'].includes(lucro)) bloqueios.push({ reg: '0110', chave: `empresa ${matriz.FILIAL}`, mensagem: 'Empresa sem o tipo de lucro (real ou presumido) no cadastro.' });
	return lucro === 'P' ? REGIME.CUMULATIVO : REGIME.NAO_CUMULATIVO;
}

async function gerar(ctx) {
	const { filial, ano, mes } = ctx;
	const opcoes = ctx.opcoes || {};
	const { dtIni, dtFin } = periodo(ano, mes);
	const lay = ctx.leiaute || await leiaute.doPeriodo(dtFin);
	const dados = ctx.dados || await leitura.ler({ filial, dtIni, dtFin });
	const { matriz } = dados;
	const avisos = [];
	const bloqueios = [];
	const resumo = totais.novo();
	const regime = regimeDaEmpresa(matriz, opcoes, bloqueios);
	const outroLucro = dados.estabelecimentos.filter((e) => texto(e.empresa.LUCRO) !== texto(matriz.LUCRO) || texto(e.empresa.REGIME_TRIBUT) !== texto(matriz.REGIME_TRIBUT));
	for (const e of outroLucro) bloqueios.push({ reg: '0110', chave: `empresa ${e.empresa.FILIAL}`, mensagem: 'Filial com o regime tributário diferente do da matriz: eles precisam ser iguais.' });
	const contas = new Contas(opcoes, texto(matriz.LUCRO).toUpperCase() === 'P');
	await contas.carregar(dtIni, dtFin, avisos);
	const base = { dtIni, dtFin, codVer: lay.codVer, opcoes, regime, avisos, bloqueios, resumo, contas };

	const partes = { A: [], C: [], D: [] };
	const estabelecimentos = [];
	for (const est of dados.estabelecimentos) {
		const ref = new Referencias();
		const grupos = documentos.separar(est, base);
		const b = blocos.montar(est.empresa, grupos, base, ref, (reg, doc) => totais.acumular(resumo, reg, doc, regime));
		for (const letra of Object.keys(partes)) partes[letra].push(...b[letra]);
		const naturezas = new Map(est.notas.map((x) => [Number(x.TRANSACAO), x.NOME_TRANSACAO]));
		estabelecimentos.push({ empresa: est.empresa, ref, naturezas, comDocumentos: b.A.length + b.C.length + b.D.length > 0 });
	}
	const zero = await bloco0.montar(base, matriz, estabelecimentos, resumo);
	for (const [tipo, cfops] of contas.faltas) {
		bloqueios.push({ reg: '0500', chave: `CFOP ${[...cfops].sort().join(', ')}`, mensagem: `Falta a conta contábil ${tipo === 'RECEITA' ? 'das receitas' : 'das compras e despesas'}: ela é obrigatória no arquivo.` });
	}

	const escritor = new Escritor(lay, { blocos: leiaute.BLOCOS, opcionais: leiaute.BLOCOS_OPCIONAIS });
	escritor.bloco('0', zero);
	for (const letra of ['A', 'C', 'D']) escritor.bloco(letra, partes[letra]);
	for (const letra of ['F', 'I', 'M', '1']) escritor.bloco(letra, []);
	const arquivo = escritor.finalizar();
	return {
		dtIni, dtFin, codVer: lay.codVer, regime, completo: false, ...arquivo, avisos, bloqueios, resumo,
		registros: [...zero, ...partes.A, ...partes.C, ...partes.D], dados,
	};
}

module.exports = { gerar, regimeDaEmpresa };
