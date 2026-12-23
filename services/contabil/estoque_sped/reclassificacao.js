const b = require('../../fiscal/dfe/banco');
const { PRI, lerProdutos } = require('./leitura');
const { n } = require('./regras');
const { r6, MOVIMENTADOS } = require('./producao');
const { ErroEstoqueSped, mudar, mesAno, fimDoMes } = require('./index');

/*
 * Reclassificação de produto (K220): parte do estoque de um código passou para outro (ex.: produto com defeito vendido com outro
 * código). O SAX não tem um movimento que ligue os dois produtos, por isso o usuário informa. Não mexe no estoque: a saída e a
 * entrada são feitas no acerto de estoque. Só com o mês aberto e no leiaute simplificado ou completo; "Apurar de novo" mantém.
 */

const falhar = (mensagem) => { throw new ErroEstoqueSped('invalido', mensagem); };
const dataBr = (iso) => iso.split('-').reverse().join('/');
const texto = (l) => `${dataBr(l.DATA)}: produto ${l.PRODUTO_ORIGEM} (${l.QUANTIDADE_ORIGEM}) para ${l.PRODUTO_DESTINO} (${l.QUANTIDADE_DESTINO})`;

function conferirMes(atual) {
	if (atual.SITUACAO === 'FECHADA') throw new ErroEstoqueSped('em_uso', `O mês ${mesAno(atual)} está fechado. Reabra para mudar as reclassificações.`);
	if (atual.LEIAUTE === 'SALDOS') falhar('Esta apuração leva só os saldos de estoque. A reclassificação vai no leiaute simplificado ou completo: ajuste o "Bloco K" nos parâmetros da empresa e apure de novo.');
}

function lerCorpo(corpo, atual) {
	const data = String(corpo.data || '');
	const fim = fimDoMes(n(atual.ANO), n(atual.MES));
	const l = { DATA: data, PRODUTO_ORIGEM: n(corpo.produto_origem), PRODUTO_DESTINO: n(corpo.produto_destino), QUANTIDADE_ORIGEM: r6(corpo.quantidade_origem), QUANTIDADE_DESTINO: r6(corpo.quantidade_destino) };
	const pendentes = [];
	if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || data < `${fim.slice(0, 8)}01` || data > fim) pendentes.push(`a data, dentro de ${mesAno(atual)}`);
	if (!(l.PRODUTO_ORIGEM > 0)) pendentes.push('o produto que saiu');
	if (!(l.PRODUTO_DESTINO > 0)) pendentes.push('o produto que entrou');
	if (!(l.QUANTIDADE_ORIGEM > 0)) pendentes.push('a quantidade que saiu');
	if (!(l.QUANTIDADE_DESTINO > 0)) pendentes.push('a quantidade que entrou');
	if (pendentes.length) falhar(`Informe ${pendentes.join(', ')}.`);
	if (l.PRODUTO_ORIGEM === l.PRODUTO_DESTINO) falhar('O produto que entrou precisa ser diferente do que saiu.');
	return l;
}

/** corpo = { data, produto_origem, produto_destino, quantidade_origem, quantidade_destino }, quantidades na unidade base. */
const incluir = (req, id, corpo = {}) => mudar(req, id, async (atual, transaction) => {
	conferirMes(atual);
	const l = lerCorpo(corpo, atual);
	const { tipos } = await lerProdutos(transaction);
	for (const p of [l.PRODUTO_ORIGEM, l.PRODUTO_DESTINO]) if (!MOVIMENTADOS.includes(tipos.get(p))) falhar(`O produto ${p} não existe ou é de um tipo que a reclassificação não aceita. Confira o "Tipo no SPED" no cadastro dele.`);
	const [igual] = await b.consultar(`SELECT ID FROM ${PRI}.sped_estoque_reclassificacao WHERE ID_APURACAO = :id AND DATA = :DATA AND PRODUTO_ORIGEM = :PRODUTO_ORIGEM AND PRODUTO_DESTINO = :PRODUTO_DESTINO`, { id: atual.ID, ...l }, transaction);
	if (igual) throw new ErroEstoqueSped('em_uso', 'Já existe uma reclassificação destes produtos nesta data. Exclua a anterior e informe a quantidade total.');
	const linha = { ID_APURACAO: atual.ID, ...l, ID_USUARIO: Number(req.userId) || null };
	await b.inserir(`INSERT INTO ${PRI}.sped_estoque_reclassificacao (${Object.keys(linha).join(', ')}) VALUES (${Object.keys(linha).map((c) => `:${c}`).join(', ')})`, linha, transaction);
	return { antes: { RECLASSIFICACAO: '' }, depois: { RECLASSIFICACAO: texto(l) } };
});

const excluir = (req, id, linha) => mudar(req, id, async (atual, transaction) => {
	conferirMes(atual);
	const [l] = await b.consultar(`SELECT ID, DATE_FORMAT(DATA, '%Y-%m-%d') DATA, PRODUTO_ORIGEM, PRODUTO_DESTINO, QUANTIDADE_ORIGEM + 0 QUANTIDADE_ORIGEM, QUANTIDADE_DESTINO + 0 QUANTIDADE_DESTINO FROM ${PRI}.sped_estoque_reclassificacao WHERE ID = :linha AND ID_APURACAO = :id`, { linha: n(linha), id: atual.ID }, transaction);
	if (!l) throw new ErroEstoqueSped('nao_encontrado', 'Reclassificação não encontrada.');
	await b.executar(`DELETE FROM ${PRI}.sped_estoque_reclassificacao WHERE ID = :linha`, { linha: l.ID }, transaction);
	return { antes: { RECLASSIFICACAO: texto({ ...l, QUANTIDADE_ORIGEM: n(l.QUANTIDADE_ORIGEM), QUANTIDADE_DESTINO: n(l.QUANTIDADE_DESTINO) }) }, depois: { RECLASSIFICACAO: '' } };
});

module.exports = { incluir, excluir };
