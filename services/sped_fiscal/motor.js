const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const leiaute = require('./leiaute');
const { Escritor } = require('./escritor');
const { Referencias } = require('./referencias');
const espelho = require('./espelho');
const bloco0 = require('./bloco0');
const blocoC = require('./blocoC');
const blocoD = require('./blocoD');
const blocoE = require('./blocoE');
const blocoH = require('./blocoH');
const bloco1 = require('./bloco1');

/*
 * SPED Fiscal: montagem do arquivo (etapa 2, docs/sped_fiscal/motor.md). Só leitura: não grava nada.
 *
 * Lê o espelho fiscal do período (espelho.ler), monta os blocos C e D (que citam participantes, itens, unidades,
 * naturezas e textos no coletor de referências), o bloco E a partir dos registros C e D já montados (o E110 fecha com o
 * arquivo), o H a partir do inventário escolhido e o 1; só então o bloco 0, com o que foi citado (inclusive os itens e
 * a conta do inventário), e completa o H010 com a unidade do 0200 e a conta do 0500. Blocos G e K saem vazios (etapa 4).
 *
 * ctx = { filial, ano, mes, opcoes }; opções (padrões em blocoC.OPCOES_PADRAO e nas descrições de blocoE/H/1):
 *   finalidade, perfil, apuracaoIpi, clasEstabInd, contador, notasServico, regimeST, gerarC176, gerarC101, gerarC120,
 *   documentosReferenciados, creditoPresumido, denegadas, informarPisCofins, saldoCredorAnterior, saldosAnteriores,
 *   ajustesApuracao, informacoesAdicionais, ajustesSt, ajustesDifal, ufsSubstituto, codigosReceita, ajustesIpi,
 *   inventario, motivoInventario, contaInventario, cstInventario, aliquotaInterna, documentosPapel, subApuracoes.
 * Opcional (testes): ctx.leiaute, ctx.dados (espelho já lido), ctx.parametros, ctx.inventario, ctx.inutilizacoes.
 */

const PRI = bancoEmpresa.banco('principal');
const doisDig = (n) => String(n).padStart(2, '0');
const texto = (v) => String(v ?? '').trim();

function periodo(ano, mes) {
	const a = Number(ano);
	const m = Number(mes);
	if (!Number.isInteger(a) || a < 2009 || !Number.isInteger(m) || m < 1 || m > 12) throw new Error('Período inválido.');
	const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
	return { dtIni: `${a}-${doisDig(m)}-01`, dtFin: `${a}-${doisDig(m)}-${doisDig(ultimo)}` };
}

// Parâmetros da empresa usados pelo bloco E, H e 1 (utils/parametros_catalogo.js, assunto sped_fiscal)
const COLUNAS_EMPRESA = ['SPED_E116', 'SPED_E250', 'SPED_E316_DIFAL', 'SPED_E316_FCP', 'SPED_REG1926', 'SPED_PERFIL_EMPRESA'];
const COLUNAS_PARAMETROS = ['sped_dia_venc_icms', 'sped_dia_venc_st', 'sped_dia_venc_difal', 'sped_cod_or_e116', 'sped_conta_inventario'];

async function lerParametros(filial) {
	const parametrosCliente = require('../../utils/parametros_cliente');
	const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
	const colE = await parametrosCliente.colunasExistentes('empresas', COLUNAS_EMPRESA);
	const [e] = colE.length ? await consultar(`SELECT ${colE.join(', ')} FROM ${PRI}.empresas WHERE FILIAL = :filial`, { filial }) : [{}];
	const colP = await parametrosCliente.colunasExistentes('empresa_parametros', COLUNAS_PARAMETROS).catch(() => []);
	const [p] = colP.length ? await consultar(`SELECT ${colP.join(', ')} FROM ${PRI}.empresa_parametros WHERE empresa_id = :filial LIMIT 1`, { filial }) : [];
	const x = { ...(e || {}), ...(p || {}) };
	const dia = (v) => (Number(v) >= 1 && Number(v) <= 31 ? Number(v) : null);
	return {
		codRecIcms: texto(x.SPED_E116), codRecSt: texto(x.SPED_E250), codRecDifal: texto(x.SPED_E316_DIFAL), codRecFcp: texto(x.SPED_E316_FCP),
		codRec1926: texto(x.SPED_REG1926), perfil: texto(x.SPED_PERFIL_EMPRESA).toUpperCase(),
		diaVencIcms: dia(x.sped_dia_venc_icms), diaVencSt: dia(x.sped_dia_venc_st), diaVencDifal: dia(x.sped_dia_venc_difal),
		codOrIcms: texto(x.sped_cod_or_e116) || '000', contaInventario: Number(x.sped_conta_inventario) || null,
	};
}

/**
 * Monta o arquivo inteiro. Devolve { dtIni, dtFin, codVer, texto, qtdLinhas, totais, erros (do escritor), avisos,
 * bloqueios (dos blocos E, H e 1), resumo, apuracao (E110, ST, DIFAL/FCP, IPI), registros }.
 */
async function gerar(ctx) {
	const { filial, ano, mes } = ctx;
	const opcoes = { ...blocoC.OPCOES_PADRAO, ...(ctx.opcoes || {}) };
	const { dtIni, dtFin } = periodo(ano, mes);
	const lay = ctx.leiaute || await leiaute.doPeriodo(dtIni);
	const base = { filial, dtIni, dtFin, codVer: lay.codVer, opcoes };
	const dados = ctx.dados || await espelho.ler(base);
	const parametros = ctx.parametros || await lerParametros(filial);
	const perfil = texto(opcoes.perfil || parametros.perfil || 'A').toUpperCase();
	const ref = new Referencias();
	const c = blocoC.montar(base, dados, ref);
	const d = blocoD.montar(base, c.grupos, dados, ref);
	const cd = [...c.registros, ...d.registros];
	const ufPropria = texto((dados.empresa || {}).ESTADO).toUpperCase();
	const e = blocoE.montar({ dtIni, dtFin, ufPropria, opcoes, parametros, codVer: lay.codVer, beneficios: dados.beneficios || new Map() }, cd);
	const h = await blocoH.montar({ filial, dtIni, dtFin, opcoes: { ...opcoes, perfil }, parametros, inventario: ctx.inventario }, ref, dados, blocoC.normalizarCst);
	const um = await bloco1.montar({ filial, dtIni, dtFin, codVer: lay.codVer, opcoes, parametros, beneficios: dados.beneficios || new Map(), inutilizacoes: ctx.inutilizacoes }, cd);
	const b0 = await bloco0.montar({ ...base, opcoes: { ...opcoes, perfil } }, ref);
	blocoH.completar(h.registros, b0);
	const escritor = new Escritor(lay);
	escritor.bloco('0', b0.registros);
	escritor.bloco('B', []);
	escritor.bloco('C', c.registros);
	escritor.bloco('D', d.registros);
	escritor.bloco('E', e.registros);
	escritor.bloco('H', h.registros);
	escritor.bloco('1', um.registros);
	const arquivo = escritor.finalizar();
	return {
		dtIni, dtFin, codVer: lay.codVer, perfil, ...arquivo,
		avisos: [...b0.avisos, ...c.avisos, ...d.avisos, ...e.avisos, ...h.avisos, ...um.avisos],
		bloqueios: [...e.bloqueios, ...h.bloqueios, ...um.bloqueios],
		resumo: { ...c.resumo, ...d.resumo, inventario: h.resumo },
		apuracao: e.apuracao,
		registros: [...b0.registros, ...cd, ...e.registros, ...h.registros, ...um.registros],
		dados,
	};
}

/** Compatibilidade com a parte 2b (testes): o arquivo inteiro. */
const gerarParcial = gerar;

module.exports = { gerar, gerarParcial, periodo, lerParametros, COLUNAS_PARAMETROS };
