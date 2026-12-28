const { PDFDocument } = require('pdf-lib');
const b = require('../../financeiro/baixa/banco');
const zip = require('../../financeiro/cobranca_bancaria/zip');
const empresas = require('./empresas');
const regras = require('./regras');
const { URLS, MAX_ETIQUETAS } = require('./tabelas');

const { ErroBaixa } = b;

/*
 * Etiquetas de expedição da Precode dos faturamentos (SAX desktop: ConsNF.pas EtiquetasPrecode1Click,
 * TIntegracaoPrecode.imprimirEtiquetaExpedicao/getEtiquetaPedido e uEtiquetaPedidoPrecode.pas).
 *
 * A etiqueta é do pedido (pedido_precode_etiqueta) e é buscada na Precode pelo código dela no pedido (cad_orca.ID_INTERNA).
 * A guardada é usada de novo, inclusive a que o desktop buscou. O formato é o da transportadora da nota
 * (cad_forn.IMPRESSAO_ETIQUETA_PRECODE): PADRAO guarda o PDF e TERMICA guarda o ZIP com os arquivos ZPL. O navegador não
 * envia ZPL direto à impressora: a etiqueta térmica sai em PDF, pedido à Precode na hora, ou em arquivo .zpl para baixar.
 */

const NOTAS = () => `SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, TRIM(IFNULL(s.NOME, '')) serie, nf.FILIAL filial, nf.PEDIDO pedido, nf.CANCELADA cancelada,
	TRIM(IFNULL(o.ID_INTERNA, '')) id_precode, IFNULL(o.PRECODE, 'N') precode, IFNULL(e.INTEGRACAO_PRECODE, 'INATIVO') integracao,
	IFNULL(e.RECUPERAR_ETIQUETA_PRECODE, 'N') recuperar, IFNULL(t.IMPRESSAO_ETIQUETA_PRECODE, 'NENHUM') formato,
	TRIM(COALESCE(NULLIF(TRIM(t.NOME_FANTASIA), ''), t.RAZAO_SOCIAL, '')) transportadora, TRIM(COALESCE(c.NOME, '')) destinatario,
	(SELECT MAX(q.ID) FROM ${b.PRI()}.pedido_precode_etiqueta q WHERE q.PEDIDO_ID = nf.PEDIDO) etiqueta
	FROM ${b.PRI()}.cad_nf nf
	LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = nf.SERIE
	LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = nf.FILIAL
	LEFT JOIN ${b.PRI()}.cad_orca o ON o.CODIGO = nf.PEDIDO AND nf.PEDIDO > 0
	LEFT JOIN ${b.PUB()}.cad_forn t ON t.CODIGO = nf.TRANSPORTADORA AND nf.TRANSPORTADORA > 0
	LEFT JOIN ${b.PUB()}.cad_clie c ON nf.CLI_FOR <> 'F' AND c.CODIGO = nf.CODIGO_CLI_FOR
	WHERE nf.CODIGO IN (:codigos)`;

/** O que impede a etiqueta da nota ('' = nada). A etiqueta já guardada só depende do pedido. Pura. */
function pendencia(n) {
	if (n.cancelada === 'S') return 'O faturamento está cancelado.';
	if (!Number(n.pedido)) return 'O faturamento não tem pedido.';
	if (Number(n.etiqueta)) return '';
	if (n.integracao !== 'ATIVO') return `A Integração Precode não está ativa na empresa ${n.filial}.`;
	if (n.precode !== 'S' || !n.id_precode) return 'O pedido não veio da Precode.';
	if (n.recuperar !== 'S') return `A empresa ${n.filial} não busca as etiquetas na Precode (opção "Recuperar etiquetas de expedição" no cadastro da empresa, no MaestriaTech desktop).`;
	if (!n.transportadora) return 'O faturamento não tem transportadora.';
	if (n.formato === 'NENHUM') return `A transportadora ${n.transportadora} está sem o tipo de etiqueta da Precode (cadastro do fornecedor no MaestriaTech desktop).`;
	return '';
}

const paraTela = (n) => ({
	codigo: Number(n.codigo), numero: n.numero, serie: n.serie, pedido: Number(n.pedido) || 0, id_precode: n.id_precode, destinatario: n.destinatario,
	transportadora: n.transportadora, formato: n.formato, etiqueta: Boolean(Number(n.etiqueta)), pendencia: pendencia(n),
});

async function notas(codigos) {
	const lista = [...new Set((codigos || []).map((c) => Number(c) || 0).filter(Boolean))];
	if (!lista.length) throw new ErroBaixa(422, 'Marque as notas para imprimir as etiquetas.');
	if (lista.length > MAX_ETIQUETAS) throw new ErroBaixa(422, `Marque até ${MAX_ETIQUETAS} notas por vez.`);
	const achadas = new Map((await b.consultar(NOTAS(), { codigos: lista })).map((n) => [Number(n.codigo), n]));
	return lista.map((c) => achadas.get(c)).filter(Boolean);
}

const listar = async (codigos) => (await notas(codigos)).map(paraTela);

const caminho = (id, tipo) => `${URLS.etiquetas}?orders=${encodeURIComponent(id)}&responseType=${tipo}`;
const ehPdf = (buf) => Buffer.isBuffer(buf) && buf.slice(0, 5).toString('latin1') === '%PDF-';

/** Textos ZPL do ZIP da Precode (o desktop imprime só os .txt). Pura. */
function lerZpl(conteudo) {
	const arquivos = zip.ler(conteudo).filter((a) => /\.(txt|zpl)$/i.test(a.nome));
	if (!arquivos.length) throw new Error('ZIP sem etiqueta.');
	return arquivos.map((a) => a.conteudo.toString('latin1'));
}

/** Confere o arquivo antes de guardar: a Precode pode responder 200 com uma mensagem no lugar da etiqueta. */
function conferir(conteudo, formato, corpoJson) {
	try {
		if (formato === 'PADRAO' ? ehPdf(conteudo) : lerZpl(conteudo).length) return;
	} catch (e) { /* cai no erro abaixo */ }
	const motivo = corpoJson && (corpoJson.mensagem || corpoJson.memsagem) ? ` ${regras.mensagemErro(200, corpoJson)}` : '';
	throw new ErroBaixa(502, `A Precode não devolveu a etiqueta.${motivo}`);
}

const lerGuardada = async (pedido) => (await b.consultar(`SELECT ID id, FORMATO formato, CONTEUDO conteudo FROM ${b.PRI()}.pedido_precode_etiqueta WHERE PEDIDO_ID = :pedido ORDER BY ID DESC LIMIT 1`, { pedido }))[0] || null;

/** A etiqueta guardada do pedido ou a da Precode, que passa a ficar guardada. Devolve { formato, conteudo, nova }. */
async function obter(nota, empresa, api) {
	const guardada = await lerGuardada(nota.pedido);
	if (guardada && guardada.conteudo && guardada.conteudo.length) return { ...guardada, nova: false };
	const json = await api.get(empresa, caminho(nota.id_precode, 'json'));
	const conteudo = await api.arquivo(empresa, caminho(nota.id_precode, nota.formato === 'PADRAO' ? 'pdf' : 'zpl'));
	conferir(conteudo, nota.formato, json);
	const valores = { pedido: nota.pedido, formato: nota.formato, conteudo, json: JSON.stringify(json).slice(0, 65000) };
	await b.emTransacao(null, async (tr) => {
		// O pedido travado evita duas etiquetas guardadas quando duas pessoas imprimem juntas
		await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.cad_orca WHERE CODIGO = :pedido FOR UPDATE`, valores, tr);
		const [ja] = await b.consultar(`SELECT ID id FROM ${b.PRI()}.pedido_precode_etiqueta WHERE PEDIDO_ID = :pedido ORDER BY ID DESC LIMIT 1`, valores, tr);
		if (ja) await b.executar(`UPDATE ${b.PRI()}.pedido_precode_etiqueta SET FORMATO = :formato, CONTEUDO = :conteudo, CONTEUDO_JSON = :json WHERE ID = :id`, { ...valores, id: ja.id }, tr);
		else await b.executar(`INSERT INTO ${b.PRI()}.pedido_precode_etiqueta (FORMATO, CONTEUDO, CONTEUDO_JSON, PEDIDO_ID) VALUES (:formato, :conteudo, :json, :pedido)`, valores, tr);
	});
	return { formato: nota.formato, conteudo, nova: true };
}

/**
 * Etiquetas das notas: tipo 'pdf' (um PDF só, na ordem pedida) ou 'zpl' (as térmicas, num texto só). O mesmo pedido sai uma
 * vez. A nota que falha não impede as outras e volta em `falhas` com o motivo.
 */
async function imprimir(codigos, { tipo = 'pdf', ctx, api }) {
	const lista = await notas(codigos);
	const pdf = await PDFDocument.create();
	const zpl = [];
	const falhas = [];
	const impressas = [];
	const pedidos = new Set();
	const configuradas = new Map();
	const daEmpresa = async (filial) => {
		if (!configuradas.has(filial)) configuradas.set(filial, await empresas.empresa(filial, ctx));
		return configuradas.get(filial);
	};
	for (const nota of lista) {
		try {
			const motivo = pendencia(nota);
			if (motivo) throw new ErroBaixa(422, motivo);
			if (pedidos.has(Number(nota.pedido))) { impressas.push(Number(nota.codigo)); continue; }
			const empresa = Number(nota.etiqueta) ? null : await daEmpresa(nota.filial);
			const etiqueta = await obter(nota, empresa, api);
			if (tipo === 'zpl') {
				if (etiqueta.formato !== 'TERMICA') throw new ErroBaixa(422, 'A etiqueta desta nota é só em PDF.');
				zpl.push(...lerZpl(etiqueta.conteudo));
			} else {
				const arquivo = etiqueta.formato === 'PADRAO' ? etiqueta.conteudo : await api.arquivo(await daEmpresa(nota.filial), caminho(nota.id_precode, 'pdf'));
				conferir(arquivo, 'PADRAO');
				const origem = await PDFDocument.load(arquivo, { ignoreEncryption: true });
				for (const p of await pdf.copyPages(origem, origem.getPageIndices())) pdf.addPage(p);
			}
			pedidos.add(Number(nota.pedido));
			impressas.push(Number(nota.codigo));
		} catch (e) {
			if (!(e instanceof ErroBaixa)) console.error(`[precode] etiqueta do faturamento ${nota.codigo}:`, e);
			falhas.push({ codigo: Number(nota.codigo), motivo: e instanceof ErroBaixa ? e.message : 'Não foi possível ler a etiqueta.' });
		}
	}
	return {
		pdf: tipo !== 'zpl' && pdf.getPageCount() ? Buffer.from(await pdf.save()).toString('base64') : '',
		zpl: zpl.join('\n'), impressas, falhas,
	};
}

module.exports = { listar, imprimir, pendencia, lerZpl, conferir };
