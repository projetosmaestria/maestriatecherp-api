const b = require('../baixa/banco');
const consulta = require('./consulta');
const { ErroHolerite } = require('./regras');
const textos = require('../../parametro/textos_empresa');
const valores = require('../../parametro/textos_empresa/valores');
const venda = require('../../documentos/provedores/venda');

/*
 * Impressão do holerite (recibo de pagamento) com o texto configurado na empresa em Parâmetros > Configuração do holerite
 * (CONFIG_HOLERITE do desktop). O holerite não tem empresa: vale a escolhida na impressão. Sem texto configurado, usa o
 * texto sugerido.
 */

async function funcionario(codigo) {
	const [f] = await b.consultar(`SELECT NOME nome, APELIDO apelido, ENDERECO endereco, NUMERO numero, COMPLEMENTO complemento, BAIRRO bairro, CEP cep, CIDADE cidade,
		ESTADO estado, TELEFONE telefone, CELULAR celular, EMAIL email, DATA_ATIVACAO data_ativacao FROM ${b.PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo });
	return f || {};
}

/** Holerite pronto para o PDF: { numero, forma, texto, configurado }. */
async function imprimir(codigo, filial) {
	const h = await consulta.lerOuFalhar(codigo);
	const [f, empresa, cfg] = await Promise.all([funcionario(h.funcionario), valores.empresa(filial), textos.ler('holerite', filial)]);
	if (!cfg) throw new ErroHolerite(404, 'Empresa não encontrada.');
	const modelo = cfg.configurado ? cfg : { forma: 'H', texto: textos.modelos.holerite };
	const comLogo = modelo.forma === 'H' && /»K1/i.test(modelo.texto);
	const dados = valores.holerite(h, { funcionario: f, empresa, logo: comLogo ? (await venda.empresa(filial)).logo : '' });
	return { numero: h.numero, configurado: cfg.configurado, forma: modelo.forma, texto: textos.preencher('holerite', modelo, dados.valores, dados.itens) };
}

module.exports = { imprimir };
