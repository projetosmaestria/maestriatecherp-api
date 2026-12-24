const { QueryTypes } = require('sequelize');
const db = require('../../../databases/sq_principal');
const b = require('../dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const r = require('./regras');
const portal = require('./portal');
const guia = require('./guia');
const transmissao = require('./transmissao');

/*
 * Transmissão da GNRE em lote (uFrmTransmissaoGNReLote.pas do desktop; docs/gnre/01_levantamento.md, decisão 10) e a
 * oferta da guia ao faturar (decisão 2). A tela confere as notas antes e envia só as guias válidas, uma por vez, pelo
 * mesmo serviço da transmissão individual.
 * Como no desktop, a guia sem receita, documento ou produto é completada com o padrão da UF ao transmitir. Aqui só quando
 * o padrão é do mesmo imposto da guia: a receita do ICMS-ST numa guia de DIFAL recolheria o imposto errado.
 */

const { ErroGnre } = guia;
const { num, texto } = r;
const PRI = () => bancoEmpresa.banco('principal');
const LIMITE = 200;
const COMPLETAVEIS = ['receita', 'documento', 'produto'];

/** Códigos das notas que atendem à condição da listagem (alias cad_nf) e têm guia por autorizar. Até LIMITE + 1. */
async function notasFiltradas(condicao) {
	if (!(await guia.estrutura()).tabela) return [];
	// Sem `replacements`: a condição já vem com os valores, e um ":" digitado na busca seria lido como parâmetro
	const linhas = await db.query(`SELECT cad_nf.CODIGO c FROM ${PRI()}.cad_nf cad_nf
		JOIN (SELECT DISTINCT NOTA_FISCAL_ID nota FROM ${PRI()}.gnre WHERE IFNULL(CODIGO_RETORNO, '') <> '402' OR DESCRICAO_RETORNO LIKE '%${r.MARCA_TESTES.trim()}') x ON x.nota = cad_nf.CODIGO
		WHERE 1 = 1${condicao} ORDER BY cad_nf.CODIGO DESC LIMIT ${LIMITE + 1}`, { type: QueryTypes.SELECT });
	return linhas.map((l) => num(l.c));
}

/** Padrão da UF para o imposto da guia, com os códigos que vão no XML. */
async function padraoDoImposto(filial, uf, imposto, t = null) {
	const [p] = await b.consultar(`SELECT rc.ID receita, TRIM(rc.CODIGO) receita_codigo, dc.ID documento, TRIM(dc.CODIGO) documento_codigo, dc.TIPO_DOCUMENTO documento_tipo,
			TRIM(ce.CODIGO) extra_codigo, ce.TIPO_CAMPOEXTRA extra_tipo, pr.ID produto, TRIM(pr.CODIGO) produto_codigo
		FROM ${PRI()}.parametro_gnre_padrao_estado pe JOIN ${PRI()}.parametro_gnre pg ON pg.ID = pe.PARAMETRO_GNRE_ID
		LEFT JOIN ${PRI()}.receitas_gnre rc ON rc.ID = pe.RECEITA_GNRE_ID AND rc.UF = pe.UF_DESTINO
		LEFT JOIN ${PRI()}.documentos_gnre dc ON dc.ID = pe.DOCUMENTO_GNRE_ID AND dc.UF = pe.UF_DESTINO
		LEFT JOIN ${PRI()}.campoextra_gnre ce ON ce.ID = dc.CAMPOEXTRA_GNRE_ID
		LEFT JOIN ${PRI()}.produtos_gnre pr ON pr.ID = pe.PRODUTO_GNRE_ID AND pr.UF = pe.UF_DESTINO
		WHERE pg.EMPRESA_ID = :filial AND pe.UF_DESTINO = :uf AND pe.TIPO_IMPOSTO = :imposto ORDER BY pe.ID LIMIT 1`, { filial: num(filial), uf, imposto }, t);
	return p || null;
}

const faltando = (g, padrao) => (padrao ? COMPLETAVEIS.filter((k) => !num(g[k]) && num(padrao[k])) : []);

/** Dados da guia como ficarão depois de completados com o padrão. */
function comPadrao(d, padrao, campos) {
	const novo = { ...d };
	for (const k of campos) novo[k] = padrao[`${k}_codigo`];
	if (campos.includes('documento')) Object.assign(novo, { documento_tipo: padrao.documento_tipo, extra_codigo: padrao.extra_codigo, extra_tipo: padrao.extra_tipo });
	return novo;
}

/** Ambiente e certificado de cada empresa, lidos uma vez por conferência. */
function leitorDeEmpresas() {
	const cache = new Map();
	return async (filial) => {
		if (!cache.has(filial)) {
			const p = await transmissao.ambienteDaEmpresa(filial);
			let motivo = p ? '' : 'Escolha o ambiente do Portal GNRE em Empresas > Parâmetros da empresa > Guia GNRE.';
			if (!motivo) {
				try { await portal.certificadoDaEmpresa(filial); } catch (e) {
					if (!(e instanceof portal.ErroPortal)) throw e;
					motivo = e.message;
				}
			}
			cache.set(filial, { producao: !!p && p.ambiente === 1, motivo });
		}
		return cache.get(filial);
	};
}

/**
 * Uma linha por guia da nota (ou uma só, sem guia): { nota, descricao, cliente, uf, guia, imposto_nome, valor, vencimento,
 * situacao, retorno, producao, acao, motivos, completar }. `acao`: transmitir, consultar (já enviada) ou null (veja os motivos).
 */
async function itensDaNota(codigo, empresa, codigoGuia = 0) {
	const n = await guia.nota(codigo);
	if (!n) return [];
	const base = { nota: num(n.codigo), descricao: guia.descricaoNota(n), cliente: texto(n.cliente_nome), uf: texto(n.uf) };
	const lista = await guia.guias(n.codigo, { guia: codigoGuia });
	if (!lista.length) return [{ ...base, guia: null, situacao: null, acao: null, completar: [], motivos: [r.motivoSemGuia(n) || 'A guia ainda não foi gerada. Use Mais ações > Gerar guia GNRE.'] }];
	const { producao, motivo: motivoEmpresa } = await empresa(num(n.filial));
	const itens = [];
	for (const g of lista) {
		const item = {
			...base, guia: g.id, imposto_nome: g.imposto_nome, valor: g.valor, vencimento: g.vencimento, situacao: g.situacao, situacao_nome: g.situacao_nome,
			retorno: texto(g.descricao_retorno), testes: g.testes, producao, acao: null, motivos: [], completar: [],
		};
		const bloqueio = r.motivoSemTransmitir(g, base.uf, producao);
		if (texto(g.recibo) && (g.situacao === 'PROCESSANDO' || texto(g.codigo_retorno) === '403')) item.acao = 'consultar';
		else if (bloqueio) item.motivos = [bloqueio];
		else if (g.situacao === 'SEM_RESPOSTA') item.motivos = ['O último envio ficou sem resposta. Confira no site do Portal GNRE e transmita pela guia da nota, em Mais ações.'];
		else {
			const padrao = await padraoDoImposto(n.filial, base.uf, g.tipo_imposto);
			const campos = faltando(g, padrao);
			item.completar = campos.map((k) => `${r.AUXILIARES[k].nome} ${padrao[`${k}_codigo`]}`);
			item.motivos = [...(motivoEmpresa ? [motivoEmpresa] : []), ...transmissao.pendencias(comPadrao(await transmissao.dadosDaGuia(n.codigo, g.id), padrao, campos))];
			if (!item.motivos.length) item.acao = 'transmitir';
		}
		itens.push(item);
	}
	return itens;
}

/** Conferência das notas, na ordem recebida. */
async function conferir(codigos) {
	const empresa = leitorDeEmpresas();
	const itens = [];
	for (let i = 0; i < codigos.length; i += 5) {
		itens.push(...(await Promise.all(codigos.slice(i, i + 5).map((c) => itensDaNota(c, empresa)))).flat());
	}
	return itens;
}

/** O que impede a transmissão ou foi recusado pelo portal (a "relação de divergências" do desktop). */
const divergencias = (itens) => itens.filter((i) => i.situacao !== 'AUTORIZADA' && (i.motivos.length || i.situacao === 'REJEITADA'))
	.map((i) => ({ ...i, motivos: [...(i.situacao === 'REJEITADA' && i.retorno ? [`Rejeitada: ${i.retorno}`] : []), ...i.motivos] }));

/** Grava o padrão da UF nos campos vazios. Devolve { antes, depois } ou null quando não há o que completar. */
async function completar(codigoNota, codigoGuia) {
	return b.emTransacao(null, async (t) => {
		const n = await guia.nota(codigoNota, t, true);
		const [antes] = await guia.guias(codigoNota, { guia: codigoGuia, t });
		if (!n || !antes || antes.motivo_sem_alterar) return null;
		const padrao = await padraoDoImposto(n.filial, texto(n.uf), antes.tipo_imposto, t);
		const campos = faltando(antes, padrao);
		if (!campos.length) return null;
		await b.executar(`UPDATE ${PRI()}.gnre SET ${campos.map((k) => `${r.AUXILIARES[k].coluna} = :${k}`).join(', ')} WHERE ID = :id`,
			{ id: antes.id, ...Object.fromEntries(campos.map((k) => [k, num(padrao[k])])) }, t);
		const [depois] = await guia.guias(codigoNota, { guia: codigoGuia, t });
		return { antes, depois };
	});
}

/** Transmite uma guia do lote: confere de novo, completa e envia. `aoCompletar(antes, depois)` audita o preenchimento. */
async function transmitir(codigoNota, codigoGuia, { usuario = null, aoCompletar = async () => {} } = {}) {
	if (!num(codigoGuia)) throw new ErroGnre(404, 'Guia GNRE não encontrada nesta nota.');
	const [item] = await itensDaNota(codigoNota, leitorDeEmpresas(), codigoGuia);
	if (!item || !item.guia) throw new ErroGnre(404, 'Guia GNRE não encontrada nesta nota.');
	if (item.acao !== 'transmitir') {
		const motivos = item.motivos.length ? item.motivos : ['A guia já foi enviada. Consulte a situação.'];
		throw new ErroGnre(422, motivos.join(' '), motivos);
	}
	const mudou = item.completar.length ? await completar(codigoNota, codigoGuia) : null;
	if (mudou) await aoCompletar(mudou.antes, mudou.depois);
	return transmissao.transmitir(codigoNota, codigoGuia, { usuario });
}

/** Das notas recém-faturadas, as que devem gerar a guia e ainda não têm. */
async function oferta(codigos) {
	if (!(await guia.estrutura()).completo) return [];
	const saida = [];
	for (const codigo of codigos) {
		const n = await guia.nota(codigo);
		if (!n || r.motivoSemGuia(n)) continue;
		const imposto = texto(n.calculo).toUpperCase();
		if ((await guia.guias(codigo)).some((g) => g.tipo_imposto === imposto)) continue;
		saida.push({ nota: num(n.codigo), descricao: guia.descricaoNota(n), cliente: texto(n.cliente_nome), uf: texto(n.uf), imposto_nome: r.IMPOSTOS[imposto], valor: r.valorDaGuia(imposto, n) });
	}
	return saida;
}

module.exports = { LIMITE, notasFiltradas, conferir, divergencias, transmitir, oferta };
