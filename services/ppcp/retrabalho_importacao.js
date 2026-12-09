const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const r = require('./retrabalho');

/*
 * PPCP > Retrabalhos > Importar planilha (decisão 8 de docs/retrabalhos/decisoes.md). O front lê o XLSX e manda as
 * linhas já lidas, com as colunas da planilha atual: ID, OP, CLIENTE, DEALER, CIDADE, UF, DATA ABERTURA,
 * DATA DA OCORRÊNCIA, CLASSIFICAÇÃO, DESCRIÇÃO DO PRODUTO, STATUS.
 *   - ID vira ID_ORIGEM (único): repetir a importação não duplica (a linha já importada é ignorada, ou atualizada com
 *     `atualizar: true`);
 *   - "OP" é o número interno do pedido (cad_orca.ID_INTERNA, ex.: 042.26.001-01); com o mesmo número em mais de um
 *     pedido, vale o mais recente (aviso);
 *   - CLIENTE, DEALER, CIDADE e UF não são gravados (vêm do pedido): só conferidos, com aviso quando diferem;
 *   - CLASSIFICAÇÃO pelo nome (sem diferenciar maiúsculas e acentos); STATUS: aberto, produção, enviado, resolvido;
 *   - datas em dd/mm/aaaa, aaaa-mm-dd ou número de série do Excel.
 */

const P = () => bancoEmpresa.prefixo();
const MAX_LINHAS = 5000;

const semAcento = (t) => String(t === undefined || t === null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const chaveTexto = (t) => semAcento(t).toUpperCase().replace(/\s+/g, ' ');
const chaveColuna = (t) => chaveTexto(t).replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');

// Coluna da planilha (normalizada) -> campo
const COLUNAS = {
	ID: 'id', OP: 'op', CLIENTE: 'cliente', DEALER: 'dealer', CIDADE: 'cidade', UF: 'uf',
	DATA_ABERTURA: 'data_abertura', DATA_DE_ABERTURA: 'data_abertura', ABERTURA: 'data_abertura',
	DATA_DA_OCORRENCIA: 'data_ocorrencia', DATA_OCORRENCIA: 'data_ocorrencia', OCORRENCIA: 'data_ocorrencia',
	CLASSIFICACAO: 'classificacao', DESCRICAO_DO_PRODUTO: 'descricao', DESCRICAO: 'descricao', STATUS: 'status', SITUACAO: 'status',
	PEDIDO: 'op',
};

const STATUS = {
	ABERTO: 'A', ABERTA: 'A', PENDENTE: 'A', NOVO: 'A',
	PRODUCAO: 'P', 'EM PRODUCAO': 'P', PRODUZINDO: 'P',
	ENVIADO: 'E', ENVIADA: 'E', EXPEDIDO: 'E',
	RESOLVIDO: 'R', RESOLVIDA: 'R', CONCLUIDO: 'R', CONCLUIDA: 'R', FINALIZADO: 'R', FINALIZADA: 'R', ENTREGUE: 'R', OK: 'R',
};

/** Linha da planilha com as chaves normalizadas (aceita "DATA DA OCORRÊNCIA", "data_ocorrencia"...). */
function normalizarLinha(bruta) {
	const linha = {};
	for (const [k, v] of Object.entries(bruta || {})) {
		const campo = COLUNAS[chaveColuna(k)] || (['id', 'op', 'cliente', 'dealer', 'cidade', 'uf', 'data_abertura', 'data_ocorrencia', 'classificacao', 'descricao', 'status'].includes(k) ? k : null);
		if (campo && (linha[campo] === undefined || linha[campo] === '')) linha[campo] = v;
	}
	return linha;
}

/** Data da planilha: dd/mm/aaaa (ou dd/mm/aa), aaaa-mm-dd, número de série do Excel. '' = vazia; null = inválida. */
function dataPlanilha(v) {
	if (v === undefined || v === null || String(v).trim() === '') return '';
	if (typeof v === 'number' || /^\d{4,5}(\.\d+)?$/.test(String(v).trim())) {
		const serie = Math.floor(Number(v));
		if (serie < 20000 || serie > 80000) return null;
		const d = new Date(Date.UTC(1899, 11, 30) + serie * 86400000);
		return d.toISOString().slice(0, 10);
	}
	const t = String(v).trim();
	let m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(\s.*)?$/);
	if (m) {
		const ano = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
		return r.dataValida(`${ano}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`);
	}
	m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
	return m ? r.dataValida(`${m[1]}-${m[2]}-${m[3]}`) : null;
}

/** Classificações (chave sem acento -> { codigo, nome, ativo }). */
async function classificacoes() {
	const linhas = await r.consultar(`SELECT CODIGO codigo, NOME nome, ATIVO ativo FROM ${P()}_principal.retrabalho_classificacao`);
	return new Map(linhas.map((k) => [chaveTexto(k.nome), { codigo: Number(k.codigo), nome: k.nome, ativo: k.ativo }]));
}

/** Retrabalhos já importados (ID_ORIGEM -> código). */
async function existentes(ids) {
	if (!ids.length) return new Map();
	const linhas = await r.consultar(`SELECT CODIGO codigo, ID_ORIGEM id FROM ${P()}_principal.retrabalho WHERE ID_ORIGEM IN (:ids)`, { ids });
	return new Map(linhas.map((l) => [String(l.id).toUpperCase(), Number(l.codigo)]));
}

const diferente = (a, b) => a && b && chaveTexto(a) !== chaveTexto(b);

/**
 * Analisa as linhas. Devolve { linhas: [{ linha, id_origem, acao: incluir|atualizar|ignorar|erro, erros, avisos,
 * existente, dados (para gravar), exibir (para a tela) }], resumo }.
 */
async function analisar(req, brutas, { atualizar = false } = {}) {
	const lista = Array.isArray(brutas) ? brutas.slice(0, MAX_LINHAS) : [];
	const normalizadas = lista.map(normalizarLinha);
	const ids = [...new Set(normalizadas.map((l) => r.texto(l.id)).filter(Boolean))];
	const [mapaClass, jaImportados] = await Promise.all([classificacoes(), existentes(ids)]);
	const cachePedido = new Map();
	const vistos = new Set();
	const resultado = [];
	for (let n = 0; n < normalizadas.length; n += 1) {
		const l = normalizadas[n];
		const erros = [];
		const avisos = [];
		const idOrigem = r.texto(l.id).slice(0, 60);
		if (!idOrigem) erros.push('Sem ID (coluna ID): a linha não pode ser importada sem ele, para não duplicar ao importar de novo.');
		else if (idOrigem.length > 30) erros.push('ID com mais de 30 caracteres.');
		else if (vistos.has(idOrigem.toUpperCase())) erros.push(`O ID ${idOrigem} aparece mais de uma vez na planilha.`);
		if (idOrigem) vistos.add(idOrigem.toUpperCase());

		// Pedido pelo número interno (coluna OP)
		const numero = r.texto(l.op);
		let pedido = null;
		if (!numero) erros.push('Sem o número do pedido (coluna OP).');
		else {
			if (!cachePedido.has(numero)) cachePedido.set(numero, await r.acharPedido(numero));
			const achado = cachePedido.get(numero);
			if (!achado) erros.push(`Pedido ${numero} não encontrado.`);
			else if (!(await filiais.liberada(req, achado.pedido.filial))) erros.push(`O pedido ${numero} é de uma empresa não liberada para você.`);
			else {
				pedido = await r.cabecalhoPedido(achado.pedido.codigo);
				if (achado.aproximado) avisos.push(`O pedido foi achado pelo início do número interno: ${achado.pedido.id_interna}.`);
				if (achado.outros.length) avisos.push(`Há ${achado.outros.length + 1} pedidos com o número ${numero}: foi usado o mais recente (código ${achado.pedido.codigo}).`);
			}
		}
		if (pedido) {
			if (diferente(l.cliente, pedido.cliente_nome) && diferente(l.cliente, pedido.cliente_apelido)) avisos.push(`Cliente na planilha "${r.texto(l.cliente)}"; no pedido, "${pedido.cliente_apelido || pedido.cliente_nome}" (vale o do pedido).`);
			if (diferente(l.dealer, pedido.dealer)) avisos.push(`Dealer na planilha "${r.texto(l.dealer)}"; no cliente do pedido, "${pedido.dealer || 'sem rede/grupo'}" (vale o do cadastro).`);
			if (diferente(l.cidade, pedido.cidade)) avisos.push(`Cidade na planilha "${r.texto(l.cidade)}"; no cliente, "${pedido.cidade || ''}".`);
			if (diferente(l.uf, pedido.uf)) avisos.push(`UF na planilha "${r.texto(l.uf)}"; no cliente, "${pedido.uf || ''}".`);
		}

		// Datas
		const abertura = dataPlanilha(l.data_abertura);
		if (abertura === null) erros.push(`Data de abertura inválida: "${r.texto(l.data_abertura)}".`);
		else if (!abertura) avisos.push('Sem data de abertura: será usada a data de hoje.');
		const ocorrencia = dataPlanilha(l.data_ocorrencia);
		if (ocorrencia === null) erros.push(`Data da ocorrência inválida: "${r.texto(l.data_ocorrencia)}".`);
		if (abertura && abertura > r.hoje()) erros.push('A data de abertura é futura.');
		if (ocorrencia && ocorrencia > r.hoje()) erros.push('A data da ocorrência é futura.');

		// Classificação e situação
		let classificacao = null;
		if (r.texto(l.classificacao)) {
			classificacao = mapaClass.get(chaveTexto(l.classificacao)) || null;
			if (!classificacao) erros.push(`Classificação desconhecida: "${r.texto(l.classificacao)}" (cadastre em Retrabalhos > Classificações ou corrija a planilha).`);
			else if (classificacao.ativo === 'N') avisos.push(`A classificação ${classificacao.nome} está inativa.`);
		} else avisos.push('Sem classificação.');
		const statusTexto = chaveTexto(l.status);
		const situacao = statusTexto ? STATUS[statusTexto] || null : 'A';
		if (!situacao) erros.push(`Status desconhecido: "${r.texto(l.status)}" (use Aberto, Produção, Enviado ou Resolvido).`);

		let descricao = r.texto(l.descricao);
		if (!descricao) { descricao = 'Importado da planilha sem descrição.'; avisos.push('Sem descrição.'); }

		// Produto: o item único do pedido
		let item = 0;
		let produto = 0;
		if (pedido) {
			const { itens } = await r.itensPedido(pedido.codigo);
			if (itens.length === 1) { item = itens[0].item; produto = itens[0].produto; }
		}

		const existente = idOrigem ? jaImportados.get(idOrigem.toUpperCase()) || 0 : 0;
		const acao = erros.length ? 'erro' : (existente ? (atualizar ? 'atualizar' : 'ignorar') : 'incluir');
		if (acao === 'ignorar') avisos.push(`Já importado no retrabalho ${existente}: a linha não muda nada (marque "atualizar" para regravar).`);
		const dados = {
			pedido: pedido ? String(pedido.codigo) : '', item, produto, data_abertura: abertura || r.hoje(), data_ocorrencia: ocorrencia || null,
			classificacao: classificacao ? classificacao.codigo : null, descricao: descricao.slice(0, 5000), situacao: situacao || 'A',
			id_origem: idOrigem, origem: 'I',
		};
		resultado.push({
			linha: n + 1, id_origem: idOrigem || null, acao, existente: existente || null, erros, avisos, dados,
			exibir: {
				pedido: pedido ? pedido.codigo : null, pedido_numero: pedido ? pedido.numero : numero || null,
				cliente: pedido ? pedido.cliente_apelido || pedido.cliente_nome : null, dealer: pedido ? pedido.dealer : null,
				cidade: pedido ? pedido.cidade : null, uf: pedido ? pedido.uf : null, empresa: pedido ? pedido.filial : null,
				data_abertura: abertura || r.hoje(), data_ocorrencia: ocorrencia || null,
				classificacao: classificacao ? classificacao.codigo : null, classificacao_nome: classificacao ? classificacao.nome : null,
				situacao: situacao || null, situacao_nome: situacao ? r.SITUACOES[situacao] : null, descricao,
				produto: produto || null,
			},
		});
	}
	const conta = (a) => resultado.filter((x) => x.acao === a).length;
	return {
		linhas: resultado,
		resumo: { total: resultado.length, incluir: conta('incluir'), atualizar: conta('atualizar'), ignorar: conta('ignorar'), erro: conta('erro'), recebidas: Array.isArray(brutas) ? brutas.length : 0, limite: MAX_LINHAS },
	};
}

module.exports = { analisar, normalizarLinha, dataPlanilha, chaveTexto, STATUS, MAX_LINHAS };
