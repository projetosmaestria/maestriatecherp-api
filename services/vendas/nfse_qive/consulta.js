const zlib = require('zlib');
const { ErroBaixa } = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const qive = require('../qive/cliente');
const { criarMemoria } = require('../qive/memoria');
const { empresasAtivas, cnpjDaEmpresa, formatarDoc } = require('../qive/empresas');
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Consulta das Notas Fiscais de Serviço Qive: empresas com a integração ativa, a lista da Qive (guardada por
 * CACHE_MINUTOS), a prévia da nota e o XML. Só consulta: nada é gravado no SAX nem na Qive.
 */

const memoria = criarMemoria({ minutos: t.CACHE_MINUTOS });
const comprimir = (xml) => (xml ? zlib.deflateRawSync(Buffer.from(xml, 'utf8')) : null);
const descomprimir = (z) => (z ? zlib.inflateRawSync(z).toString('utf8') : '');

/** Opções da tela: empresas ativas, tipos e limites. */
async function opcoes() {
	return {
		empresas: await empresasAtivas(),
		tipos: Object.fromEntries(Object.entries(t.TIPOS).map(([k, v]) => [k, { rotulo: v.rotulo, ajuda: v.ajuda }])),
		tipo_padrao: t.TIPO_PADRAO, dias_padrao: t.DIAS_PADRAO, max_notas: t.MAX_NOTAS, cache_minutos: t.CACHE_MINUTOS,
	};
}

/** Busca na Qive e monta a consulta guardada: { consulta, notas (resumos), xml: Map(id → { original, abrasf } comprimidos) }. */
async function consultarQive(consulta) {
	const config = await qive.configuracaoAtiva(consulta.empresa);
	const cnpj = consulta.somente_cnpj ? await cnpjDaEmpresa(consulta.empresa) : '';
	if (consulta.somente_cnpj && !cnpj) throw new ErroBaixa(422, 'A empresa não tem CNPJ no cadastro. Desmarque "Apenas o CNPJ da empresa" ou corrija o cadastro da empresa.');
	const { notas: brutas, truncado } = await qive.buscarNfse(config, {
		papel: t.TIPOS[consulta.tipo].papel, cnpj, de: consulta.de, ate: consulta.ate, maximo: t.MAX_NOTAS,
	});

	const notas = [];
	const xml = new Map();
	for (const n of brutas) {
		if (!n.id || xml.has(n.id)) continue; // o mesmo id em duas páginas: fica um (o Locate do desktop)
		notas.push(regras.resumirNfse(n.id, n.xml, n.xmlAbrasf));
		xml.set(n.id, { original: comprimir(n.xml), abrasf: comprimir(n.xmlAbrasf) });
	}
	return { consulta, notas, xml, truncado, consultado_em: new Date().toISOString(), base: bancoEmpresa.prefixo() };
}

/** Consulta guardada (ou nova, quando atualizar ou vencida). */
async function obter(consulta, { atualizar = false } = {}) {
	const chave = regras.chaveConsulta(bancoEmpresa.prefixo(), consulta);
	const guardada = !atualizar && memoria.ler(chave);
	if (guardada) return guardada;
	return memoria.gravar(chave, await consultarQive(consulta));
}

const paraLista = (n) => ({
	...n,
	prestador_doc: formatarDoc(n.prestador_doc), tomador_doc: formatarDoc(n.tomador_doc), intermediario_doc: formatarDoc(n.intermediario_doc),
});

/** Lista para a grid: filtros da Qive + busca, ordem e página. */
async function listar(q = {}) {
	const consulta = regras.normalizarConsulta(q);
	const lista = regras.normalizarLista(q);
	const dados = await obter(consulta, { atualizar: q.atualizar === '1' || q.atualizar === 'S' });
	const r = regras.aplicarLista(dados.notas, lista);
	return {
		total: r.total, total_valor: r.total_valor, data: r.data.map(paraLista),
		total_qive: dados.notas.length, sem_leitura: dados.notas.filter((n) => n.layout === 'desconhecido').length,
		truncado: dados.truncado, consultado_em: dados.consultado_em, consulta,
	};
}

/**
 * A nota de um id: da consulta guardada desta empresa ou, se ela já venceu, da mesma consulta feita de novo (a Qive
 * não tem busca de NFS-e pelo id). Devolve { id, consulta, resumo, original, abrasf }.
 */
async function notaDaConsulta(q = {}) {
	const id = String(q.id ?? '').trim();
	if (!regras.idValido(id)) throw new ErroBaixa(422, 'Identificação da nota inválida.');
	const consulta = regras.normalizarConsulta(q);
	const daEmpresa = (v) => v.base === bancoEmpresa.prefixo() && v.consulta.empresa === consulta.empresa;
	const acharNa = (dados) => {
		const xml = dados.xml.get(id);
		return xml ? { dados, xml } : null;
	};
	const achado = memoria.procurar((v) => daEmpresa(v) && acharNa(v))
		|| acharNa(await obter(consulta));
	if (!achado) throw new ErroBaixa(404, 'A nota não foi encontrada na Qive para esta empresa, este tipo e este período. Clique em "Consultar a Qive" e tente de novo.');
	return {
		id, consulta: achado.dados.consulta, resumo: achado.dados.notas.find((n) => n.id === id),
		original: descomprimir(achado.xml.original), abrasf: descomprimir(achado.xml.abrasf),
	};
}

/** Prévia da nota: o resumo e o XML disponível (original e ABRASF). */
async function detalhe(q = {}) {
	const n = await notaDaConsulta(q);
	return { id: n.id, resumo: paraLista(n.resumo), tem_xml: Boolean(n.original), tem_xml_abrasf: Boolean(n.abrasf) };
}

/** XML da nota para baixar: o original da prefeitura (padrão) ou o ABRASF da Qive (formato=abrasf). */
async function xml(q = {}) {
	const n = await notaDaConsulta(q);
	const abrasf = q.formato === 'abrasf';
	const conteudo = abrasf ? n.abrasf : n.original || n.abrasf;
	if (!conteudo) throw new ErroBaixa(404, abrasf ? 'A Qive não mandou o XML no padrão ABRASF desta nota.' : 'A Qive não mandou o XML desta nota.');
	const nome = (n.resumo && (n.resumo.chave_nfse || n.resumo.numero)) || n.id;
	return { id: n.id, nome: `${String(nome).replace(/[^\w.-]/g, '')}-nfse${abrasf ? '-abrasf' : ''}.xml`, xml: conteudo };
}

module.exports = { opcoes, listar, detalhe, xml, memoria };
