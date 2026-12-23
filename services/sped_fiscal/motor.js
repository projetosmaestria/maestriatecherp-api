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
const blocoG = require('./blocoG');
const blocoH = require('./blocoH');
const blocoK = require('./blocoK');
const bloco1 = require('./bloco1');
const ressarcimentoSt = require('./ressarcimentoSt');
const icmsRs = require('./icmsRs');

/*
 * SPED Fiscal: montagem do arquivo (etapa 2, docs/sped_fiscal/motor.md). Só leitura: não grava nada.
 *
 * Lê o espelho fiscal do período (espelho.ler), monta os blocos C e D (que citam participantes, itens, unidades,
 * naturezas e textos no coletor de referências), o bloco E a partir dos registros C e D já montados (o E110 fecha com o
 * arquivo), o H a partir do inventário escolhido e o 1; só então o bloco 0, com o que foi citado (inclusive os itens e
 * a conta do inventário), e completa o H010 com a unidade do 0200 e a conta do 0500. O bloco G (CIAP,
 * etapa 4a) é montado antes do E, porque o crédito entra na apuração como ajuste (E111); o mesmo vale para o ressarcimento
 * de ST do PR e de SC (etapa 4b, ressarcimentoSt.js) e para a importação e a antecipação do RS (etapa 4d, icmsRs.js). O bloco K
 * (blocoK.js) leva o estoque fechado do mês e cita itens e participantes: é montado antes do bloco 0.
 *
 * ctx = { filial, ano, mes, opcoes }; opções (padrões em blocoC.OPCOES_PADRAO e nas descrições de blocoE/H/1):
 *   finalidade, perfil, apuracaoIpi, clasEstabInd, contador, notasServico, regimeST, gerarC176, gerarC101, gerarC120,
 *   documentosReferenciados, creditoPresumido, denegadas, informarPisCofins, saldoCredorAnterior, saldosAnteriores,
 *   ajustesApuracao, informacoesAdicionais, ajustesSt, ajustesDifal, ufsSubstituto, codigosReceita, ajustesIpi,
 *   inventario, inventarioSt, motivoInventario, contaInventario, cstInventario, aliquotaInterna, documentosPapel, subApuracoes,
 *   exportacoes, valoresAgregados, ttd478 (SC; sem a opção, vale o parâmetro sped_ttd_478).
 * Opcional (testes): ctx.leiaute, ctx.dados (espelho já lido), ctx.parametros, ctx.inventario, ctx.inutilizacoes, ctx.notasExportacao, ctx.municipios, ctx.ciap, ctx.estoque.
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
const COLUNAS_PARAMETROS = ['sped_dia_venc_icms', 'sped_dia_venc_st', 'sped_dia_venc_difal', 'sped_cod_or_e116', 'sped_conta_inventario', 'sped_ajuste_ciap', 'sped_ajuste_ressarc_st', 'sped_bloco_k', 'sped_energia_classe', 'sped_energia_ligacao', 'sped_ttd_478'];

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
		ajusteCiap: texto(x.sped_ajuste_ciap).toUpperCase(), ajusteRessarcimentoSt: texto(x.sped_ajuste_ressarc_st).toUpperCase(),
		blocoK: texto(x.sped_bloco_k).toUpperCase(),
		energiaClasse: texto(x.sped_energia_classe).toUpperCase(), energiaLigacao: texto(x.sped_energia_ligacao).toUpperCase(),
		ttd478: texto(x.sped_ttd_478).toUpperCase() === 'S',
	};
}

/**
 * Monta o arquivo inteiro. Devolve { dtIni, dtFin, codVer, texto, qtdLinhas, totais, erros (do escritor), avisos,
 * bloqueios (dos blocos G, E, H, K e 1), resumo, apuracao (E110, ST, DIFAL/FCP, IPI), registros }.
 */
async function gerar(ctx) {
	const { filial, ano, mes } = ctx;
	const opcoes = { ...blocoC.OPCOES_PADRAO, ...(ctx.opcoes || {}) };
	const { dtIni, dtFin } = periodo(ano, mes);
	const lay = ctx.leiaute || await leiaute.doPeriodo(dtIni);
	const base = { filial, dtIni, dtFin, codVer: lay.codVer, opcoes };
	const parametros = ctx.parametros || await lerParametros(filial);
	if (opcoes.ttd478 === undefined) opcoes.ttd478 = !!parametros.ttd478;
	const dados = ctx.dados || await espelho.ler(base);
	const perfil = texto(opcoes.perfil || parametros.perfil || 'A').toUpperCase();
	const ref = new Referencias();
	const c = blocoC.montar({ ...base, parametros }, dados, ref);
	const d = blocoD.montar(base, c.grupos, dados, ref);
	const cd = [...c.registros, ...d.registros];
	const ufPropria = texto((dados.empresa || {}).ESTADO).toUpperCase();
	const g = await blocoG.montar({ filial, dtIni, dtFin, ufPropria, empresa: dados.empresa || {}, opcoes, parametros, ciap: ctx.ciap }, ref, cd);
	if (g.registros.length && !lay.registros.has('G110')) throw new leiaute.ErroLeiaute('O leiaute do SPED Fiscal no banco não tem o bloco G (CIAP): aplique de novo o scripts_banco/script_sped_leiaute.sql.');
	if (!lay.registros.has('C191') && cd.some((r) => r.REG === 'C191')) throw new leiaute.ErroLeiaute('O leiaute do SPED Fiscal no banco não tem o registro C191 (FCP): aplique de novo o scripts_banco/script_sped_leiaute.sql.');
	const st = ressarcimentoSt.montar({ ano, mes, opcoes, parametros }, dados, cd);
	if (!lay.registros.has('C112') && cd.some((r) => r.REG === 'C112')) throw new leiaute.ErroLeiaute('O leiaute do SPED Fiscal no banco não tem o registro C112 (guia da importação): aplique de novo o scripts_banco/script_sped_leiaute.sql.');
	const rs = icmsRs.montar({ dtIni, dtFin, opcoes }, dados, ref);
	const automaticos = [g.ajuste, st.ajuste, ...rs.ajustes].filter(Boolean);
	const opcoesE = automaticos.length ? { ...opcoes, ajustesApuracao: [...(opcoes.ajustesApuracao || []), ...automaticos] } : opcoes;
	const e = blocoE.montar({ dtIni, dtFin, ufPropria, opcoes: opcoesE, parametros, codVer: lay.codVer, beneficios: dados.beneficios || new Map() }, cd);
	const h = await blocoH.montar({ filial, dtIni, dtFin, opcoes: { ...opcoes, perfil }, parametros, inventario: ctx.inventario, inventarioSt: ctx.inventarioSt, mediasSt: ctx.mediasSt }, ref, dados, blocoC.normalizarCst);
	// NPF 3/2020 do PR, art. 6º, § 2º: a recuperação do ST pede o estoque do último dia do mês anterior
	if (st.ajuste && ufPropria === 'PR' && !opcoes.inventarioSt) h.avisos.push({ reg: 'H005', chave: '', mensagem: 'há recuperação de ST no período e o Paraná pede o estoque do último dia do mês anterior: escolha o inventário em "Inventário dos produtos com ST"' });
	const um = await bloco1.montar({ filial, dtIni, dtFin, ufPropria, codVer: lay.codVer, opcoes, parametros, beneficios: dados.beneficios || new Map(), inutilizacoes: ctx.inutilizacoes, notasExportacao: ctx.notasExportacao, municipios: ctx.municipios }, cd, ref);
	if (um.registros.some((r) => ['1100', '1400'].includes(r.REG)) && !(lay.registros.has('1100') && lay.registros.has('1400'))) throw new leiaute.ErroLeiaute('O leiaute do SPED Fiscal no banco não tem os registros 1100 e 1400: aplique de novo o scripts_banco/script_sped_leiaute.sql.');
	const k = await blocoK.montar({ filial, dtIni, dtFin, empresa: dados.empresa || {}, opcoes, parametros, estoque: ctx.estoque }, ref);
	if (k.registros.length && !(lay.registros.has('K200') && lay.registros.has('K230'))) throw new leiaute.ErroLeiaute('O leiaute do SPED Fiscal no banco não tem o estoque do bloco K: aplique de novo o scripts_banco/script_sped_leiaute.sql.');
	const b0 = await bloco0.montar({ ...base, opcoes: { ...opcoes, perfil } }, ref);
	k.bloqueios.push(...blocoK.conferirTipos(k.registros, b0));
	blocoH.completar(h.registros, b0);
	const escritor = new Escritor(lay);
	escritor.bloco('0', b0.registros);
	escritor.bloco('B', []);
	escritor.bloco('C', c.registros);
	escritor.bloco('D', d.registros);
	escritor.bloco('E', e.registros);
	escritor.bloco('G', g.registros);
	escritor.bloco('H', h.registros);
	escritor.bloco('K', k.registros);
	escritor.bloco('1', um.registros);
	const arquivo = escritor.finalizar();
	return {
		dtIni, dtFin, codVer: lay.codVer, perfil, ...arquivo,
		avisos: [...b0.avisos, ...c.avisos, ...d.avisos, ...g.avisos, ...st.avisos, ...rs.avisos, ...e.avisos, ...h.avisos, ...k.avisos, ...um.avisos],
		bloqueios: [...g.bloqueios, ...st.bloqueios, ...e.bloqueios, ...h.bloqueios, ...k.bloqueios, ...um.bloqueios],
		resumo: { ...c.resumo, ...d.resumo, inventario: h.resumo, ciap: g.resumo, ressarcimentoSt: st.resumo, icmsRs: rs.resumo, blocoK: k.resumo },
		apuracao: e.apuracao && Object.keys(um.apuracao).length ? { ...e.apuracao, subApuracoes: um.apuracao } : e.apuracao,
		registros: [...b0.registros, ...cd, ...e.registros, ...g.registros, ...h.registros, ...k.registros, ...um.registros],
		dados,
	};
}

/**
 * CIAP do período sem montar o arquivo inteiro (tela do CIAP e "CIAP parcelas do período" do SPED Fiscal): índice de
 * participação calculado do espelho e o bloco G. Devolve { dtIni, dtFin, indice, g (o de blocoG.montar) }.
 */
async function apurarCiap(ctx) {
	const { dtIni, dtFin } = periodo(ctx.ano, ctx.mes);
	const base = { filial: ctx.filial, dtIni, dtFin, codVer: '020', opcoes: { ...blocoC.OPCOES_PADRAO, ...(ctx.opcoes || {}) } };
	const dados = ctx.dados || await espelho.ler(base);
	const ref = new Referencias();
	const c = blocoC.montar(base, dados, ref);
	const d = blocoD.montar(base, c.grupos, dados, ref);
	const cd = [...c.registros, ...d.registros];
	const parametros = ctx.parametros || await lerParametros(ctx.filial);
	const ufPropria = texto((dados.empresa || {}).ESTADO).toUpperCase();
	const g = await blocoG.montar({ ...base, ufPropria, empresa: dados.empresa || {}, parametros, ciap: ctx.ciap }, new Referencias(), cd);
	return { dtIni, dtFin, indice: blocoG.indiceParticipacao(cd), g };
}

/** Compatibilidade com a parte 2b (testes): o arquivo inteiro. */
const gerarParcial = gerar;

module.exports = { gerar, apurarCiap, gerarParcial, periodo, lerParametros, COLUNAS_PARAMETROS };
