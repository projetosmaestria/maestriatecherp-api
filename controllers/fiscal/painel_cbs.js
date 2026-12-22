const helper = require('../../utils/helper.util');
const painel = require('../../services/fiscal/painel_cbs');

/*
 * Contábil e Escrita > Painel da CBS: só a parte HTTP (permissão e resposta). Regras em services/fiscal/painel_cbs e
 * decisões em docs/fiscal/painel_cbs.md. Permissão 1064.01; cada bloco confere a permissão da tela de origem (créditos
 * 1052.01, débitos 1060.01, pagamentos 1063.01) e, sem ela, volta com o cadeado.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Relatórios &gt; 1064 - Painel da CBS &gt; Marcar Consultar (1064.01)';

module.exports.index = async (req, res) => {
	if (!(await helper.verificarPermissao('1064.01', req.userId))) {
		return res.status(403).json({ message: `Você não tem permissão para consultar o painel da CBS.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`, permissao: '1064.01' });
	}
	try {
		const permissoes = new Map();
		const pode = (codigo) => {
			if (!permissoes.has(codigo)) permissoes.set(codigo, helper.verificarPermissao(codigo, req.userId).then((v) => !!v));
			return permissoes.get(codigo);
		};
		res.json({ data: await painel.consulta.montar({ req, pode }) });
	} catch (erro) {
		if (erro && erro.status >= 400 && erro.status < 600) return res.status(erro.status).json({ message: erro.message, erros: erro.erros || [erro.message], sem_script: !!erro.semScript });
		console.error('Painel da CBS: erro ao carregar:', erro);
		return res.status(500).json({ message: 'Não foi possível carregar o painel da CBS.' });
	}
};
