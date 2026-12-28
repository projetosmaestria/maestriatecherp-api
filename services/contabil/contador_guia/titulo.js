const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametrosCliente = require('../../../utils/parametros_cliente');
const tituloAberto = require('../../financeiro/baixa/titulo');
const contasPagar = require('../../financeiro/contas_pagar');
const regras = require('./regras');

/*
 * A guia no contas a pagar (decisões 3 a 5 da etapa 6): título em aberto pela rotina única (entra na alçada por gatilho), com
 * o PDF em anexo e, na guia de tributo, o código de barras. A guia é paga por uma pessoa, fora da remessa, como o DARF da CBS.
 */

const { ErroGuia, texto } = regras;
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const n = (v) => Number(v) || 0;
const semTabela = (e) => /doesn't exist|ER_NO_SUCH_TABLE/i.test(e.message);
const LOG = { tabela: 'ct_pagar', entidade: 'Conta a pagar', rotulos: { documento: 'Documento', fornecedor: 'Fornecedor', valor: 'Valor', vencimento: 'Vencimento', competencia: 'Competência', plano: 'Plano financeiro', centro: 'Centro de custo' } };

const nomes = {
	fornecedor: (codigo, t) => b.consultar(`SELECT CODIGO codigo, TRIM(IF(NOME_FANTASIA REGEXP '[0-9A-Za-z]', NOME_FANTASIA, RAZAO_SOCIAL)) nome, IFNULL(ATIVO, 'S') ativo FROM ${PUB()}.cad_forn WHERE CODIGO = :codigo`, { codigo }, t),
	plano: (codigo, t) => b.consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, IF(IFNULL(ATIVO, 'S') <> 'N' AND TIPO = 'O', 'S', 'N') ativo FROM ${PRI()}.plano_financeiro WHERE CODIGO = :codigo`, { codigo }, t),
	centro: (codigo, t) => b.consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, IFNULL(ATIVO, 'S') ativo FROM ${PRI()}.centro_custo WHERE CODIGO = :codigo`, { codigo }, t),
};
const ler = async (campo, codigo, t) => { const [l] = n(codigo) > 0 ? await nomes[campo](n(codigo), t) : []; return l ? { codigo: n(l.codigo), nome: l.nome, ativo: l.ativo !== 'N' } : null; };

const exigeCentro = async (filial, t) => { const [e] = await b.consultar(`SELECT CENTRO_CUSTO_OBRIGATORIO v FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial }, t); return !!e && String(e.v || '').toUpperCase() === 'S'; };

/** Sugestão para gerar a conta: o que está nos parâmetros da empresa para o tipo da guia. */
async function padroes({ filial, tipo }) {
	const campos = ['fornecedor', 'plano', 'centro'];
	const coluna = (c) => `guia_${tipo.toLowerCase()}_${c}`;
	const existem = await parametrosCliente.colunasExistentes('empresa_parametros', campos.map(coluna)).catch(() => []);
	const [p] = existem.length ? await b.consultar(`SELECT ${existem.join(', ')} FROM ${PRI()}.empresa_parametros WHERE empresa_id = :filial LIMIT 1`, { filial }) : [];
	const r = { exige_centro: await exigeCentro(filial) };
	for (const c of campos) {
		const lido = await ler(c, p && p[coluna(c)]);
		r[c] = lido && lido.ativo ? { codigo: lido.codigo, nome: lido.nome } : null;
	}
	return r;
}

async function conferir(guia, corpo, t) {
	const erros = [];
	const [fornecedor, plano, centro] = await Promise.all(['fornecedor', 'plano', 'centro'].map((c) => ler(c, corpo[c], t)));
	if (!n(corpo.fornecedor)) erros.push('Escolha o fornecedor.');
	else if (!fornecedor || !fornecedor.ativo) erros.push('O fornecedor não existe ou está inativo.');
	if (!n(corpo.plano)) erros.push('Escolha o plano financeiro.');
	else if (!plano || !plano.ativo) erros.push('O plano financeiro não existe, está inativo ou não recebe lançamento.');
	if (n(corpo.centro) && (!centro || !centro.ativo)) erros.push('O centro de custo não existe ou está inativo.');
	else if (!n(corpo.centro) && await exigeCentro(guia.filial, t)) erros.push('Escolha o centro de custo: ele é obrigatório nesta empresa.');
	if (erros.length) throw new ErroGuia(422, erros.join('<br>'), { erros });
	return { fornecedor, plano, centro };
}

/** Cria o título da guia (linha de consulta.lerLinha) e devolve { codigo, depois } para o log. */
async function criar(guia, corpo, usuario, t) {
	const c = await conferir(guia, corpo, t);
	const nome = regras.nomeGuia(guia);
	const mes = regras.mesBr(guia.competencia);
	const documento = `${(guia.tipo === 'DAS' ? 'DAS' : nome).slice(0, 30 - mes.length - 1).trim()} ${mes}`; // cabe em 30 caracteres
	const linha = regras.linhaDigitavel(guia.codigo_barras);
	const historico = [`${nome} de ${mes}, guia enviada pelo MaestriaTech.`, linha ? `Linha digitavel: ${linha}.` : '', 'Tributo: pague pelo internet banking (fora da remessa de pagamentos).'].filter(Boolean).join(' ');
	const codigo = await tituloAberto.inserirPagar(t, {
		filial: n(guia.filial), documento, fornecedor: c.fornecedor.codigo, valor: regras.r2(guia.valor), data: guia.vencimento, historico, plano: c.plano.codigo, centro: c.centro ? c.centro.codigo : 0,
		lancamento: regras.hojeSP(), competencia: mes, parcela: 1, comprador: usuario,
	});
	if (linha && guia.codigo_barras[0] === '8') {
		// Código de tributo: a remessa recusa com a explicação. O boleto comum fica só no histórico, para não entrar na remessa
		try {
			await b.executar(`INSERT INTO ${FIN()}.pagamento_titulo (PAGAR_ID, CODIGO_BARRAS, LINHA_DIGITAVEL, BOLETO_VALOR, BOLETO_VENCIMENTO, BENEFICIARIO_NOME, ATUALIZADO_EM, ATUALIZADO_POR)
				VALUES (:id, :codigo, :linha, :valor, :vencimento, :nome, NOW(), :usuario)`,
			{ id: codigo, codigo: guia.codigo_barras, linha: linha.replace(/\D/g, ''), valor: regras.r2(guia.valor), vencimento: guia.vencimento, nome: texto(c.fornecedor.nome).slice(0, 60), usuario }, t);
		} catch (e) { if (!semTabela(e)) throw e; }
	}
	const [arquivo] = await b.consultar(`SELECT ARQUIVO conteudo FROM ${PRI()}.contador_arquivo WHERE GUIA_ID = :id ORDER BY ID DESC LIMIT 1`, { id: guia.codigo }, t);
	if (arquivo) {
		const anexo = await b.inserir(`INSERT INTO ${PRI()}.anexo (DESCRICAO, TIPO_ARQUIVO, ARQUIVO, DATA_CADASTRO, DATA_ALTERACAO) VALUES (:descricao, '.PDF', :conteudo, CURDATE(), CURDATE())`, { descricao: `${documento}`.slice(0, 50), conteudo: arquivo.conteudo }, t);
		await b.inserir(`INSERT INTO ${PRI()}.anexo_conta_pagar (CONTA_PAGAR_ID, ANEXO_ID) VALUES (:codigo, :anexo)`, { codigo, anexo }, t);
	}
	return {
		codigo, documento,
		depois: { documento, fornecedor: `${c.fornecedor.codigo} - ${c.fornecedor.nome}`, valor: regras.moeda(guia.valor), vencimento: guia.vencimento, competencia: mes, plano: `${c.plano.codigo} - ${c.plano.nome}`, centro: c.centro ? `${c.centro.codigo} - ${c.centro.nome}` : '' },
	};
}

/** Exclui o título em aberto da guia substituída ou cancelada. Pago, em remessa ou com lançamento: 409, e nada muda. */
async function excluir(guia, acao, t) {
	if (!n(guia.titulo)) return null;
	const codigo = n(guia.titulo);
	const recusar = (motivo) => new ErroGuia(409, `Não é possível ${acao}: a conta a pagar ${codigo} ${motivo}.`);
	const bloqueios = await contasPagar.bloqueiosExclusao([codigo], t);
	if (bloqueios.size) throw recusar(bloqueios.get(codigo).join(' e '));
	try {
		await b.executar(`DELETE FROM ${PRI()}.anexo WHERE ID IN (SELECT ANEXO_ID FROM (SELECT ANEXO_ID FROM ${PRI()}.anexo_conta_pagar WHERE CONTA_PAGAR_ID = :codigo) x)`, { codigo }, t);
		await contasPagar.excluir([codigo], t);
	} catch (e) {
		// Recusado por gatilho do banco (alçada ou remessa)
		const original = (e && (e.parent || e.original)) || e;
		if (original && original.sqlState === '45000') throw recusar(`não pode ser excluída (${original.sqlMessage})`);
		throw e;
	}
	return { codigo, antes: { documento: texto(guia.titulo_documento), valor: regras.moeda(guia.valor), vencimento: guia.vencimento } };
}

module.exports = { padroes, criar, excluir, LOG };
