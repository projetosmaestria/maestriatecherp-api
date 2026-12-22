const helper = require('../../utils/helper.util');
const { ErroMalaDireta } = require('../../services/mala_direta/comum');

/*
 * Parte HTTP comum das malas diretas: a permissão "Acessar" da tela (Utilitários > Etiquetas no desktop), os códigos
 * codificados da tela e a resposta dos erros. Cada controller declara as rotas com `rota(contexto, funcao)`.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Utilitários &gt; Etiquetas';

const decodificar = (v) => helper.verificarDecodificarPk(v);
const codigo = (v) => Number(decodificar(v)) || 0;
const pk = (v) => (v ? helper.verificarCodificarPk(v) : null);

/** `codigo` = permissão (ex.: "318.01"); `item` = nome dela na árvore ("318 - Veículos"); `nome` = o que a tela imprime. */
function criarBase({ codigo: permissao, item, nome }) {
	const PERMISSAO = { codigo: permissao, caminho: `${CAMINHO} &gt; ${item}` };

	async function exigir(req, res) {
		if (await helper.verificarPermissao(permissao, req.userId)) return true;
		res.status(403).json({
			message: `Você não tem permissão para imprimir etiquetas de ${nome} (mala direta).<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${PERMISSAO.caminho} &gt; Marcar Acessar (${permissao})</small>`,
			permissao,
		});
		return false;
	}

	/** Rota protegida: confere a permissão, responde o que a função devolver e trata os erros. */
	const rota = (contexto, funcao) => async (req, res) => {
		try {
			if (!await exigir(req, res)) return;
			res.json(await funcao(req));
		} catch (e) {
			if (e instanceof ErroMalaDireta) return res.status(e.status).json({ message: e.message, ...(e.detalhes || {}) });
			console.error(`Mala direta de ${nome} - erro ao ${contexto}:`, e);
			res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
		}
	};

	return { rota, PERMISSAO };
}

module.exports = { criarBase, decodificar, codigo, pk };
