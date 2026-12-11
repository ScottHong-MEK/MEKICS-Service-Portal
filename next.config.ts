import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'export', // 정적 HTML 내보내기
  images: {
    unoptimized: true, // 이미지 최적화 에러 방지
  },
  basePath: '/MEKICS-Service-Portal', // GitHub Pages 경로 설정
  // 개발 서버(npm run dev)를 IP 주소로 열 때 허용 (사내망에서 다른 PC로 확인용)
  allowedDevOrigins: ['192.168.2.202'],
  typescript: {
    ignoreBuildErrors: true, // 빌드 시 타입 에러 방지
  },
};

export default nextConfig;