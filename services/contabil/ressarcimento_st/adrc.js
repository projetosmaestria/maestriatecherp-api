const zlib = require('zlib');
const b = require('../../fiscal/dfe/banco');
const auditoria = require('../../../utils/auditoria');
const filiais = require('../../../utils/filiais_usuario');
const cadastros = require('../../sped_fiscal/bloco0');
const { ErroRessarcimento, relerMes, doAdrc } = require('./index');
const leitura = require('./leitura');
const { n, r2, stRetidoAntes } = require('./regras');
const { montar } = require('./adrc_arquivo');
const { validar, ALIQUOTAS } = require('./adrc_validar');

/*
 * Arquivo ADRC-ST do Paraná (docs/sped_fiscal/adrc_st.md): junta os dados das notas da apuração, monta, confere com as
 * regras do manual e guarda. Só sai arquivo sem erro e com o mesmo total da apuração.
 *   conferir  mostra os erros e os avisos, sem gravar;   gerar  grava;   listar e baixar  os arquivos já gerados;
 *   informar  o que o portal da Receita respondeu (recibo, protocolo ou rejeição). O protocolo libera o fechamento do mês.
 * O CST, o CFOP, o número do item e o destinatário vêm do XML da nota; sem ele, do lançamento.
 */

const { PRI } = leitura;
const GUIA_OBRIGATORIA = '2025-06-01'; // registro 1115
const algarismos = (v) => String(v ?? '').replace(/\D/g, '');
const dataIso = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10));
const reais = (v) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const citar = (lista) => `${lista.slice(0, 20).join(', ')}${lista.length > 20 ? ' e outros' : ''}`;
const mesAno = (a) => `${String(a.MES).padStart(2, '0')}/${a.ANO}`;

/** CST de 2 algarismos ou CSOSN de 3, como no XML, a partir do lançamento (que traz a origem na frente). */
function cstDoLancamento(cst) {
	const c = algarismos(cst);
	if (c.length === 4) return c.slice(1);
	return c.length === 3 && !/^(10[1-3]|20[1-3]|500|900)$/.test(c) ? c.slice(1) : c;
}

/** Alíquota interna da compra. A calculada pelos valores da nota tem erro de centavos: 19,49 é 19,5. */
function aliquotaInterna(compras) {
	const ultima = [...compras].filter((c) => n(c.aliquota_st) > 0).sort((x, y) => (x.data < y.data ? 1 : -1))[0];
	if (!ultima) return 0;
	const redonda = Math.round(n(ultima.aliquota_st) * 2) / 2;
	return Math.abs(redonda - n(ultima.aliquota_st)) <= 0.06 ? redonda : r2(ultima.aliquota_st);
}

/** Notas que mudaram desde a apuração: o arquivo sairia diferente do que foi apurado. */
function notasMudadas({ itens, usadas, notas }) {
	const mudaram = new Set();
	const diferente = (x, y) => Math.abs(n(x) - n(y)) > 0.000001;
	const vendas = new Map(notas.comDireito.map((s) => [s.id_mvto, s]));
	const gravados = new Set(itens.map((i) => n(i.ID_MVTO)));
	for (const i of itens) {
		const s = vendas.get(n(i.ID_MVTO));
		if (!s || s.produto !== n(i.PRODUTO) || diferente(s.quantidade, i.QUANTIDADE) || Math.abs(n(s.icms_destacado) - n(i.ICMS_DESTACADO)) > 0.004 || diferente(notas.devolucoes.saidas.porItem.get(s.id_mvto), i.QUANTIDADE_DEVOLVIDA)) mudaram.add(s ? s.numero : `de código ${i.ID_NOTA}`);
	}
	for (const s of notas.comDireito) if (notas.produtos.includes(s.produto) && !gravados.has(s.id_mvto)) mudaram.add(s.numero);
	const compras = new Map(notas.compras.map((c) => [c.id_mvto, c]));
	const primeiroMes = new Map();
	for (const e of usadas) {
		const c = compras.get(n(e.ID_MVTO));
		if (!c || diferente(c.quantidade, e.QUANTIDADE) || diferente(notas.devolucoes.compras.porItem.get(c.id_mvto), e.QUANTIDADE_DEVOLVIDA)) mudaram.add(c ? c.numero : `de código ${e.ID_NOTA}`);
		else if (!primeiroMes.has(c.produto) || c.data.slice(0, 7) < primeiroMes.get(c.produto)) primeiroMes.set(c.produto, c.data.slice(0, 7));
	}
	const conhecidas = new Set(usadas.map((e) => n(e.ID_MVTO)));
	for (const c of notas.compras) if (!conhecidas.has(c.id_mvto) && c.data.slice(0, 7) >= primeiroMes.get(c.produto) && (n(c.valor_subst) > 0 || stRetidoAntes(c.cst))) mudaram.add(c.numero);
	return [...mudaram];
}

/** Dados do documento, do XML e do lançamento. dados = { id_mvto, chave, numero, item, cst, cfop, total, desconto, quantidade }. */
function documentoDe(x, xml, parceiros) {
	const doXml = xml.get(x.id_mvto);
	const p = parceiros.get(`${x.cli_for}${x.cod_cli_for}`) || {};
	return {
		id_mvto: x.id_mvto, data: x.emissao || x.data, chave: x.chave, numero: n(x.numero), item: doXml ? doXml.item : x.item, cst: (doXml && doXml.cst) || cstDoLancamento(x.cst), cfop: (doXml && doXml.cfop) || algarismos(x.cfop),
		unitario: n(x.quantidade) > 0 ? (n(x.total) - n(x.desconto)) / n(x.quantidade) : 0,
		doc_dest: (doXml && doXml.doc_dest) || cadastros.documento(p.DOC, p.FIS_JUR === 'F' ? 11 : 14), uf_dest: (doXml && doXml.uf_dest) || x.uf_dest || String(p.ESTADO || '').trim().toUpperCase(),
	};
}
/** Sem o XML, o CFOP da compra é o do lançamento (1.403) e o arquivo pede o da nota do fornecedor (5.403). */
const cfopDoFornecedor = (cfop) => cfop.replace(/^1/, '5').replace(/^2/, '6');

const guiaDe = (e) => (e.TIPO_GUIA && e.NUMERO_GUIA ? { tipo: e.TIPO_GUIA, numero: e.NUMERO_GUIA, emissao: dataIso(e.DATA_EMISSAO_GUIA), pagamento: dataIso(e.DATA_PAGAMENTO_GUIA), codigo: e.CODIGO_ARRECADACAO, valor: n(e.VALOR_GUIA) } : null);

/** Devoluções ligadas aos itens do produto, com os dados do documento. */
function devolucoesDe(casadas, itens, xml, parceiros) {
	const ids = new Set(itens.map((i) => i.id_mvto));
	const mapa = new Map();
	for (const l of casadas.ligacoes) {
		if (!ids.has(l.id_mvto)) continue;
		if (!mapa.has(l.devolucao.id_mvto)) mapa.set(l.devolucao.id_mvto, { ...documentoDe(l.devolucao, xml, parceiros), ligacoes: [] });
		mapa.get(l.devolucao.id_mvto).ligacoes.push({ id_mvto: l.id_mvto, quantidade: l.quantidade });
	}
	return [...mapa.values()];
}

async function lerApuracao(req, id, transaction) {
	const [a] = await b.consultar(`SELECT * FROM ${PRI}.ressarcimento_st_apuracao WHERE ID = :id${transaction ? ' FOR UPDATE' : ''}`, { id: n(id) }, transaction);
	if (!a || !(await filiais.liberada(req, n(a.FILIAL)))) throw new ErroRessarcimento('nao_encontrado', 'Apuração não encontrada ou de empresa não liberada para você.');
	if (!doAdrc(a.UF)) throw new ErroRessarcimento('invalido', 'O arquivo ADRC-ST é só para empresas do Paraná.');
	return a;
}

const lerArquivos = (id, transaction) => b.consultar(`SELECT A.ID, A.FINALIDADE, A.SITUACAO, A.RECIBO, A.PROTOCOLO, A.VALOR_OUTRA_UF, A.VALOR_FECOP, A.QTD_LINHAS, A.DATA_GERACAO, A.DATA_PROTOCOLO, TRIM(V.NOME) GERADO_POR,
		DATE_FORMAT(A.DATA_GERACAO, '%Y-%m-%d %H:%i') GERADO_EM, DATE_FORMAT(A.DATA_PROTOCOLO, '%Y-%m-%d %H:%i') PROTOCOLO_EM
	FROM ${PRI}.ressarcimento_st_arquivo A LEFT JOIN ${leitura.PUB}.cad_vend V ON V.CODIGO = A.ID_USUARIO WHERE A.ID_APURACAO = :id ORDER BY A.ID DESC`, { id: n(id) }, transaction);

/** Arquivo que a Receita já recebeu: o próximo do mês tem de ser substituto (regras A07-20 e A07-30). */
const recebido = (x) => ['ENVIADO', 'VALIDADO'].includes(x.SITUACAO) || (x.SITUACAO === 'SUBSTITUIDO' && !!(x.RECIBO || x.PROTOCOLO));

/** O arquivo gerado não vale mais: o mês foi apurado de novo ou a guia de uma compra dele mudou. */
const GUIA_MUDOU = (campo) => `(SELECT MAX(E.DATA_ALTERACAO) FROM ${PRI}.ressarcimento_st_entrada E JOIN ${PRI}.ressarcimento_st_consumo C ON C.ID_ENTRADA = E.ID JOIN ${PRI}.ressarcimento_st_item I ON I.ID = C.ID_ITEM WHERE I.ID_APURACAO = ${campo})`;

function escolherFinalidade(pedida, arquivos) {
	const jaEnviado = arquivos.some(recebido);
	const finalidade = String(pedida || '').trim().toUpperCase() || (jaEnviado ? 'SUBSTITUTO' : 'ORIGINAL');
	if (!['ORIGINAL', 'SUBSTITUTO'].includes(finalidade)) throw new ErroRessarcimento('invalido', 'Escolha se o arquivo é original ou substituto.');
	if (finalidade === 'ORIGINAL' && jaEnviado) throw new ErroRessarcimento('invalido', 'O arquivo original deste mês já foi enviado: gere um substituto.');
	return finalidade;
}

/** Monta e confere o arquivo da apuração. Lança erro se o mês não está pronto ou se as notas mudaram. */
async function preparar(a, finalidadePedida, transaction) {
	if (a.SITUACAO !== 'ABERTA') throw new ErroRessarcimento('em_uso', `O mês ${mesAno(a)} está fechado. Reabra e apure de novo para gerar outro arquivo.`);
	if (a.DESATUALIZADA === 'S') throw new ErroRessarcimento('em_uso', 'Um mês anterior ou uma compra mudou depois desta apuração. Apure de novo antes de gerar o arquivo.');
	if (n(a.PENDENTES) > 0) throw new ErroRessarcimento('em_uso', `Há ${a.PENDENTES} item(ns) com pendência. Resolva e apure de novo antes de gerar o arquivo.`);
	const arquivos = await lerArquivos(a.ID, transaction);
	const finalidade = escolherFinalidade(finalidadePedida, arquivos);

	const itens = await b.consultar(`SELECT ID_NOTA, ID_MVTO, PRODUTO, QUANTIDADE, QUANTIDADE_DEVOLVIDA, ICMS_DESTACADO, SITUACAO FROM ${PRI}.ressarcimento_st_item WHERE ID_APURACAO = :id`, { id: a.ID }, transaction);
	const calculados = itens.filter((i) => i.SITUACAO === 'CALCULADO');
	if (!calculados.length) throw new ErroRessarcimento('invalido', `O mês ${mesAno(a)} não tem venda com direito à recuperação: não há arquivo a gerar.`);
	const usadas = await b.consultar(`SELECT E.* FROM ${PRI}.ressarcimento_st_entrada E WHERE E.ID IN (SELECT C.ID_ENTRADA FROM ${PRI}.ressarcimento_st_consumo C JOIN ${PRI}.ressarcimento_st_item I ON I.ID = C.ID_ITEM WHERE I.ID_APURACAO = :id AND I.SITUACAO = 'CALCULADO')`, { id: a.ID }, transaction);
	const notas = await relerMes({ filial: n(a.FILIAL), ano: a.ANO, mes: a.MES, uf: a.UF }, transaction);
	const mudaram = notasMudadas({ itens, usadas, notas });
	if (mudaram.length) throw new ErroRessarcimento('em_uso', `Notas mudaram depois da apuração (${citar(mudaram)}). Apure o mês de novo antes de gerar o arquivo.`);

	const idsVenda = new Set(calculados.map((i) => n(i.ID_MVTO)));
	const vendas = notas.comDireito.filter((s) => idsVenda.has(s.id_mvto));
	const entradas = new Map(usadas.map((e) => [n(e.ID_MVTO), e]));
	const compras = notas.compras.filter((c) => entradas.has(c.id_mvto));
	const { devolucoes } = notas;
	const lidas = [...vendas, ...compras, ...[...devolucoes.saidas.ligacoes, ...devolucoes.compras.ligacoes].map((l) => l.devolucao)];
	const xml = await leitura.lerXml(lidas, transaction);
	const parceiros = await cadastros.lerParticipantes([...new Set(lidas.filter((x) => ['C', 'F'].includes(x.cli_for) && n(x.cod_cli_for) > 0).map((x) => `${x.cli_for}${x.cod_cli_for}`))]);
	const codigos = [...new Set(vendas.map((v) => v.produto))].sort((x, y) => x - y);
	const fichas = await cadastros.lerProdutos(codigos);
	const cests = await cadastros.lerCest(fichas);
	const empresa = await cadastros.lerEmpresa(n(a.FILIAL));

	const semXml = new Set();
	const produtos = codigos.map((codigo) => {
		const ficha = fichas.get(codigo) || { unidades: [] };
		const unidade = cadastros.unidadeBase(ficha.unidades);
		const doProduto = {
			vendas: vendas.filter((v) => v.produto === codigo).map((v) => ({ ...documentoDe(v, xml, parceiros), quantidade: v.quantidade, quantidade_devolvida: n(devolucoes.saidas.porItem.get(v.id_mvto)), icms_destacado: v.icms_destacado })),
			compras: compras.filter((c) => c.produto === codigo).map((c) => {
				const e = entradas.get(c.id_mvto);
				const d = documentoDe(c, xml, parceiros);
				if (!xml.has(c.id_mvto)) semXml.add(d.numero);
				if (!(xml.get(c.id_mvto) || {}).cfop) d.cfop = cfopDoFornecedor(d.cfop);
				return {
					...d, data_entrada: c.data, responsavel: e.RESPONSAVEL, quantidade: n(e.QUANTIDADE), quantidade_devolvida: n(e.QUANTIDADE_DEVOLVIDA), base_st: n(e.BASE_ST), aliquota_st: n(e.ALIQUOTA_ST),
					valor_icms: n(e.VALOR_ICMS), valor_st: n(e.VALOR_ST), valor_fcp_st: n(e.VALOR_FCP_ST), guia: guiaDe(e),
				};
			}),
		};
		return {
			codigo, cod: `P${codigo}`, gtin: unidade ? cadastros.gtin(unidade.CODIGO_BARRAS) : '', ncm: algarismos(ficha.NCM), cest: cests.get(codigo) || '', descricao: ficha.DESCRICAO, unidade: unidade ? cadastros.unidade(unidade.SIGLA) : 'UN',
			aliquota: aliquotaInterna(doProduto.compras.map((c) => ({ ...c, data: c.data_entrada }))), ...doProduto,
			devolucoesVenda: devolucoesDe(devolucoes.saidas, doProduto.vendas, xml, parceiros), devolucoesCompra: devolucoesDe(devolucoes.compras, doProduto.compras, xml, parceiros),
		};
	});
	const arquivo = montar({ mes: notas.m.chave, finalidade, empresa: { cnpj: cadastros.documento(empresa.CNPJ, 14), ie: algarismos(empresa.INSCRICAO), nome: empresa.RAZAO_SOCIAL }, produtos });
	const erros = validar(arquivo.texto);
	if (Math.abs(arquivo.valor - n(a.VALOR_TOTAL)) > 0.004 || Math.abs(arquivo.fecop - n(a.VALOR_FCP_ST)) > 0.004) {
		erros.unshift({ linha: 0, registro: '9000', regra: 'apuracao', mensagem: `O total do arquivo (R$ ${reais(arquivo.valor)}) é diferente do apurado (R$ ${reais(a.VALOR_TOTAL)}). Apure o mês de novo.` });
	}
	const fora = await leitura.lerForaDoAdrc(n(a.FILIAL), notas.m.inicio, notas.m.fim, codigos, transaction);
	return { ...arquivo, finalidade, erros, arquivos, avisos: montarAvisos({ produtos, fora, finalidade, arquivos, semXml: [...semXml] }) };
}

function montarAvisos({ produtos, fora, finalidade, arquivos, semXml }) {
	const avisos = [];
	const outras = [fora.consumidor ? `${fora.consumidor} nota(s) para consumidor final` : '', fora.simples ? `${fora.simples} nota(s) para empresas do Simples Nacional` : ''].filter(Boolean);
	if (outras.length) avisos.push(`Há vendas dentro do estado com ST retido no mês: ${outras.join(' e ')}. A norma pede todas no mesmo arquivo, e a venda a consumidor final pode gerar imposto a pagar. O MaestriaTech só gera as vendas para outros estados: confira com o contador antes de enviar.`);
	if (fora.transferencias) avisos.push(`Os produtos do arquivo têm ${fora.transferencias} nota(s) de entrada por transferência entre filiais no mês, que não entram no arquivo.`);
	const combustiveis = produtos.filter((p) => p.cest.startsWith('06')).map((p) => p.codigo);
	if (combustiveis.length) avisos.push(`Combustíveis e lubrificantes têm regras próprias no ADRC-ST, que o MaestriaTech não atende (produtos ${citar(combustiveis)}).`);
	const aliquotas = [...new Set(produtos.map((p) => p.aliquota + (p.compras.some((c) => c.valor_fcp_st > 0) ? 2 : 0)).filter((x) => x > 0 && !ALIQUOTAS.includes(x)))].sort((x, y) => x - y);
	if (aliquotas.length) avisos.push(`O manual da Receita só lista as alíquotas internas de ${ALIQUOTAS.join(', ')}%, e há produto com ${aliquotas.map((x) => String(x).replace('.', ',')).join(', ')}%. Envie antes no ambiente de testes do portal para confirmar que o arquivo é aceito.`);
	if (semXml.length) avisos.push(`Compras sem o XML guardado: o CST, o CFOP e o número do item saíram do lançamento (notas ${citar(semXml)}). Confira com a nota do fornecedor.`);
	const semGuia = [...new Set(produtos.flatMap((p) => p.compras.filter((c) => c.responsavel === 'PROPRIO_DECLARANTE' && !c.guia && c.data_entrada >= GUIA_OBRIGATORIA).map((c) => c.numero)))];
	if (semGuia.length) avisos.push(`Compras com o ST pago pela empresa sem os dados da guia de recolhimento, pedidos desde 06/2025 (notas ${citar(semGuia)}).`);
	if (finalidade === 'SUBSTITUTO') avisos.push(arquivos.some((x) => x.SITUACAO === 'VALIDADO') ? 'O arquivo substitui um que já tem protocolo. Se a recuperação dele já foi pedida no SPED Fiscal, a Receita não aceita a troca.' : 'O arquivo substituto só é aceito se o original do mês já foi enviado.');
	return avisos;
}

/** Erros e avisos do arquivo, sem gravar. */
async function conferir(req, id, q = {}) {
	const r = await preparar(await lerApuracao(req, id), q.finalidade);
	return { finalidade: r.finalidade, valor: r.valor, valor_fecop: r.fecop, linhas: r.linhas, erros: r.erros, avisos: r.avisos };
}

async function gerar(req, id, corpo = {}) {
	const saida = await b.emTransacao(null, async (transaction) => {
		const a = await lerApuracao(req, id, transaction);
		const r = await preparar(a, corpo.finalidade, transaction);
		if (r.erros.length) {
			const erro = new ErroRessarcimento('invalido', `O arquivo não foi gerado: ${r.erros.length === 1 ? 'há 1 problema' : `há ${r.erros.length} problemas`} a corrigir.`);
			erro.erros = r.erros;
			throw erro;
		}
		// O que foi gerado e não enviado perde a validade
		await b.executar(`UPDATE ${PRI}.ressarcimento_st_arquivo SET SITUACAO = 'SUBSTITUIDO' WHERE ID_APURACAO = :id AND SITUACAO = 'GERADO'`, { id: a.ID }, transaction);
		const codigo = await b.inserir(`INSERT INTO ${PRI}.ressarcimento_st_arquivo (ID_APURACAO, FINALIDADE, SITUACAO, VALOR_OUTRA_UF, VALOR_FECOP, QTD_LINHAS, CONTEUDO_GZ, ID_USUARIO, DATA_GERACAO)
			VALUES (:apuracao, :finalidade, 'GERADO', :valor, :fecop, :linhas, :conteudo, :usuario, :agora)`, {
			apuracao: a.ID, finalidade: r.finalidade, valor: r.valor, fecop: r.fecop, linhas: r.linhas, conteudo: zlib.gzipSync(Buffer.from(r.texto, 'utf8')), usuario: n(req.userId) || null, agora: new Date(),
		}, transaction);
		return { codigo, apuracao: n(a.ID), finalidade: r.finalidade, valor: r.valor, valor_fecop: r.fecop, linhas: r.linhas, avisos: r.avisos };
	});
	await auditoria.registrar(req, {
		tabela: 'ressarcimento_st_apuracao', entidade: 'Ressarcimento de ST', registroId: saida.apuracao, acao: 'A', antes: { ARQUIVO: null },
		depois: { ARQUIVO: `${FINALIDADES[saida.finalidade]}, R$ ${reais(saida.valor)}` }, rotulos: { ARQUIVO: 'Arquivo ADRC-ST gerado' },
	});
	return saida;
}

const FINALIDADES = { ORIGINAL: 'Original', SUBSTITUTO: 'Substituto' };
const SITUACOES = { GERADO: 'Gerado', ENVIADO: 'Enviado', VALIDADO: 'Com protocolo', REJEITADO: 'Rejeitado', SUBSTITUIDO: 'Substituído' };

/** Arquivos da apuração, do mais novo ao mais antigo. desatualizado = o mês foi apurado de novo depois dele. */
async function listar(req, id) {
	const a = await lerApuracao(req, id);
	const arquivos = await lerArquivos(a.ID);
	const [m] = arquivos.some((x) => x.SITUACAO === 'GERADO') ? await b.consultar(`SELECT ${GUIA_MUDOU(':id')} em`, { id: a.ID }) : [];
	const mudouEm = Math.max(new Date(a.DATA_APURACAO), m && m.em ? new Date(m.em) : 0);
	return {
		aberta: a.SITUACAO === 'ABERTA', finalidade_sugerida: arquivos.some(recebido) ? 'SUBSTITUTO' : 'ORIGINAL',
		data: arquivos.map((x, i) => ({
			codigo: n(x.ID), finalidade: x.FINALIDADE, finalidade_nome: FINALIDADES[x.FINALIDADE], situacao: x.SITUACAO, situacao_nome: SITUACOES[x.SITUACAO], recibo: x.RECIBO || '', protocolo: x.PROTOCOLO || '',
			valor: r2(x.VALOR_OUTRA_UF), valor_fecop: r2(x.VALOR_FECOP), linhas: n(x.QTD_LINHAS), gerado_em: x.GERADO_EM, gerado_por: x.GERADO_POR || '', protocolo_em: x.PROTOCOLO_EM || null,
			desatualizado: x.SITUACAO === 'GERADO' && (a.DESATUALIZADA === 'S' || mudouEm > new Date(x.DATA_GERACAO)),
			aceita_retorno: i === 0 && a.SITUACAO === 'ABERTA' && RETORNOS.includes(x.SITUACAO),
		})),
	};
}

/* O que se informa do arquivo mais novo. GERADO desfaz um engano. */
const RETORNOS = ['GERADO', 'ENVIADO', 'VALIDADO', 'REJEITADO'];

/** corpo = { situacao, recibo, protocolo }: a resposta do portal da Receita para o arquivo mais novo do mês. */
async function informar(req, id, idArquivo, corpo = {}) {
	const limpo = (v) => String(v ?? '').trim();
	const situacao = limpo(corpo.situacao).toUpperCase();
	const recibo = situacao === 'GERADO' ? '' : limpo(corpo.recibo);
	const protocolo = situacao === 'VALIDADO' ? limpo(corpo.protocolo) : '';
	if (!RETORNOS.includes(situacao)) throw new ErroRessarcimento('invalido', 'Escolha a situação do arquivo no portal da Receita.');
	if (situacao === 'ENVIADO' && !recibo) throw new ErroRessarcimento('invalido', 'Informe o recibo de entrega do arquivo.');
	if (situacao === 'VALIDADO' && !protocolo) throw new ErroRessarcimento('invalido', 'Informe o protocolo do ADRC-ST.');
	if (recibo.length > 60 || protocolo.length > 60) throw new ErroRessarcimento('invalido', 'O recibo e o protocolo têm no máximo 60 caracteres.');
	const saida = await b.emTransacao(null, async (transaction) => {
		const a = await lerApuracao(req, id, transaction);
		const arquivos = await lerArquivos(a.ID, transaction);
		const atual = arquivos.find((x) => n(x.ID) === n(idArquivo));
		if (!atual) throw new ErroRessarcimento('nao_encontrado', 'Arquivo não encontrado.');
		if (a.SITUACAO !== 'ABERTA') throw new ErroRessarcimento('em_uso', `O mês ${mesAno(a)} está fechado. Reabra para mudar o protocolo.`);
		if (atual !== arquivos[0]) throw new ErroRessarcimento('em_uso', 'Há um arquivo mais novo deste mês: informe a resposta dele.');
		await b.executar(`UPDATE ${PRI}.ressarcimento_st_arquivo SET SITUACAO = :situacao, RECIBO = :recibo, PROTOCOLO = :protocolo, DATA_PROTOCOLO = :data WHERE ID = :id`,
			{ situacao, recibo: recibo || null, protocolo: protocolo || null, data: protocolo ? new Date() : null, id: atual.ID }, transaction);
		// O substituto aceito toma o lugar do anterior; se a informação for desfeita, o anterior volta a valer
		const anterior = arquivos.slice(1).find((x) => x.PROTOCOLO && ['VALIDADO', 'SUBSTITUIDO'].includes(x.SITUACAO));
		if (anterior) await b.executar(`UPDATE ${PRI}.ressarcimento_st_arquivo SET SITUACAO = :situacao WHERE ID = :id`, { situacao: situacao === 'VALIDADO' ? 'SUBSTITUIDO' : 'VALIDADO', id: anterior.ID }, transaction);
		await b.executar(`UPDATE ${PRI}.ressarcimento_st_apuracao SET PROTOCOLO = :protocolo WHERE ID = :id`, { protocolo: protocolo || (anterior ? anterior.PROTOCOLO : null), id: a.ID }, transaction);
		const resumo = (s, r, p) => ({ ARQUIVO: SITUACOES[s], RECIBO: r || null, PROTOCOLO: p || null });
		return { apuracao: n(a.ID), antes: resumo(atual.SITUACAO, atual.RECIBO, atual.PROTOCOLO), depois: resumo(situacao, recibo, protocolo) };
	});
	await auditoria.registrar(req, {
		tabela: 'ressarcimento_st_apuracao', entidade: 'Ressarcimento de ST', registroId: saida.apuracao, acao: 'A', antes: saida.antes, depois: saida.depois,
		rotulos: { ARQUIVO: 'Arquivo ADRC-ST', RECIBO: 'Recibo de entrega', PROTOCOLO: 'Protocolo' },
	});
	return { situacao, situacao_nome: SITUACOES[situacao], recibo, protocolo };
}

/** Conteúdo de um arquivo: { nome (sem extensão), texto }. */
async function ler(req, id, idArquivo) {
	const a = await lerApuracao(req, id);
	const [x] = await b.consultar(`SELECT A.ID, A.CONTEUDO_GZ FROM ${PRI}.ressarcimento_st_arquivo A WHERE A.ID = :arquivo AND A.ID_APURACAO = :id`, { arquivo: n(idArquivo), id: a.ID });
	if (!x) throw new ErroRessarcimento('nao_encontrado', 'Arquivo não encontrado.');
	const texto = zlib.gunzipSync(Buffer.from(x.CONTEUDO_GZ));
	const cnpj = /^[^|]*\|[^|]*\|[^|]*\|(\d{14})\|/.exec(texto.toString('utf8').slice(0, 200));
	return { nome: `ADRCST_${cnpj ? cnpj[1] : a.FILIAL}_${String(a.MES).padStart(2, '0')}${a.ANO}_${x.ID}`, texto };
}

module.exports = { conferir, gerar, listar, informar, ler, cstDoLancamento, aliquotaInterna };
