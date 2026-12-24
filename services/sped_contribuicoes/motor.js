const leiaute = require('./leiaute');
const leitura = require('./leitura');
const documentos = require('./documentos');
const blocos = require('./blocos');
const bloco0 = require('./bloco0');
const blocoF = require('./blocoF');
const apuracao = require('./apuracao');
const informados = require('./informados');
const f150 = require('./estoque_abertura/f150');
const totais = require('./totais');
const { CST_SEM_TRIBUTACAO } = require('./tabelas');
const { Contas } = require('./contas');
const { REGIME, r2 } = require('./regras');
const { Escritor } = require('../sped_fiscal/escritor');
const { Referencias } = require('../sped_fiscal/referencias');
const { lerProdutos, documento } = require('../sped_fiscal/bloco0');
const { periodo } = require('../sped_fiscal/motor');

/*
 * SPED PIS/COFINS (EFD-Contribuições): montagem do arquivo (etapa 5, docs/sped_contribuicoes/02_motor.md). Só leitura.
 *
 * Um arquivo por raiz do CNPJ. Lê o espelho de cada estabelecimento, separa as notas pelo CST dos itens (documentos.js),
 * monta os blocos A, C e D (blocos.js), o F com os lançamentos digitados (blocoF.js), os blocos M e 1 com a apuração
 * (apuracao.js) e, por último, o bloco 0, com o que cada estabelecimento citou. O bloco I (instituições financeiras) sai vazio.
 *
 * ctx = { filial, ano, mes, opcoes }; opções:
 *   regime '1' | '2' | '3' (padrão: lucro real = 1, presumido = 2), apropriacao '2' rateio (padrão) | '1' direta,
 *   finalidade '0' | '1' e reciboAnterior, atividade, contador (como no SPED Fiscal),
 *   contas { receita, credito, cfop } no lugar das gravadas e dispensaEcd (contas.js),
 *   naturezas { '<nota>|<item>' ou '<nota>': natureza } (decisão 6), fretes { '<nota>': { indNatFrt, cst } } (decisão 7).
 * Opcional (testes): ctx.leiaute, ctx.dados (o de leitura.ler), ctx.informados (o de informados.ler) e ctx.estoque (o de f150.ler).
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

/** NCM dos produtos das receitas sem tributação (natureza da receita do M410). */
async function lerNcm(registros) {
	const codigos = new Set();
	for (const r of registros) if (CST_SEM_TRIBUTACAO.has(r.CST_PIS)) for (const [produto] of r._produtos || []) codigos.add(produto);
	const produtos = codigos.size ? await lerProdutos([...codigos]) : new Map();
	return new Map([...produtos].map(([codigo, p]) => [codigo, String(p.NCM ?? '').replace(/\D/g, '')]));
}

/** Nota de serviço com retenção e nenhum lançamento de retenção no mês: o valor retido só é abatido pelo lançamento (F600). */
function avisarRetencoes(registros, lancamentos, avisos) {
	const total = r2(registros.filter((r) => r.REG === 'A100').reduce((s, r) => s + Number(r.VL_PIS_RET || 0) + Number(r.VL_COFINS_RET || 0), 0));
	if (total && !lancamentos.some((l) => l.TIPO === 'RETENCAO')) avisos.push({ reg: 'F600', chave: `total retido: ${total.toFixed(2).replace('.', ',')}`, mensagem: 'Há PIS/COFINS retido nas notas de serviço e nenhuma retenção informada no mês: sem o lançamento ela não é abatida.' });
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
	const digitado = ctx.informados || (ctx.dados ? informados.vazio() : await informados.ler(leitura.raizCnpj(matriz.CNPJ), dtIni));
	const contas = new Contas({ ...opcoes, contas: opcoes.contas || digitado.contas }, texto(matriz.LUCRO).toUpperCase() === 'P');
	await contas.carregar(dtIni, dtFin, avisos, digitado.lancamentos.map((l) => l.CONTA));
	const base = { dtIni, dtFin, codVer: lay.codVer, opcoes, regime, avisos, bloqueios, resumo, contas };

	const partes = { A: [], C: [], D: [] };
	const estabelecimentos = [];
	for (const est of dados.estabelecimentos) {
		const ref = new Referencias();
		const grupos = documentos.separar(est, base);
		const b = blocos.montar(est.empresa, grupos, base, ref, (reg, doc) => totais.acumular(resumo, reg, doc, regime, Number(est.empresa.FILIAL)));
		for (const letra of Object.keys(partes)) partes[letra].push(...b[letra]);
		const naturezas = new Map(est.notas.map((x) => [Number(x.TRANSACAO), x.NOME_TRANSACAO]));
		estabelecimentos.push({ empresa: est.empresa, ref, naturezas, comDocumentos: b.A.length + b.C.length + b.D.length > 0 });
	}
	partes.F = blocoF.montar(base, estabelecimentos, digitado.lancamentos);
	const apurado = apuracao.apurar({
		...base, rateio: regime !== REGIME.CUMULATIVO && String(opcoes.apropriacao ?? '2') !== '1', lancamentos: digitado.lancamentos, naturezas: digitado.naturezas, creditosAnteriores: digitado.creditos,
		ncm: await lerNcm([...partes.C]), cnpjs: new Map(dados.estabelecimentos.map((e) => [Number(e.empresa.FILIAL), documento(e.empresa.CNPJ, 14)])),
	}, [...partes.A, ...partes.C, ...partes.D, ...partes.F]);
	// Depois da apuração: o crédito do estoque de abertura é da CBS e não entra nos blocos M e 1
	const abertura = f150.incluir(partes.F, ctx.estoque || (ctx.dados ? null : await f150.ler(leitura.raizCnpj(matriz.CNPJ), dtIni)), { leiaute: lay, matriz, estabelecimentos, bloqueios, avisos });
	partes.F = abertura.F;
	avisarRetencoes(partes.A, digitado.lancamentos, avisos);
	const zero = await bloco0.montar(base, matriz, estabelecimentos, resumo);
	for (const [tipo, cfops] of contas.faltas) {
		bloqueios.push({ reg: '0500', chave: `CFOP ${[...cfops].sort().join(', ')}`, mensagem: `Falta a conta contábil ${tipo === 'RECEITA' ? 'das receitas' : 'das compras e despesas'}: ela é obrigatória no arquivo.` });
	}

	const escritor = new Escritor(lay, { blocos: leiaute.BLOCOS, opcionais: leiaute.BLOCOS_OPCIONAIS });
	escritor.bloco('0', zero);
	for (const letra of ['A', 'C', 'D']) escritor.bloco(letra, partes[letra]);
	escritor.bloco('F', partes.F);
	escritor.bloco('I', []);
	escritor.bloco('M', apurado.M);
	escritor.bloco('1', apurado['1']);
	const arquivo = escritor.finalizar();
	return {
		dtIni, dtFin, codVer: lay.codVer, regime, completo: true, ...arquivo, avisos, bloqueios, resumo, saldos: apurado.saldos, estoque: abertura.estoque,
		registros: [...zero, ...partes.A, ...partes.C, ...partes.D, ...partes.F, ...apurado.M, ...apurado['1']], dados,
	};
}

module.exports = { gerar, regimeDaEmpresa };
